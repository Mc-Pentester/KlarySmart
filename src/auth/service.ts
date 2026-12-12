import {
  createSessionToken,
  hashRateLimitKey,
  hashSessionToken,
  verifyPasswordOrDummy,
} from "./crypto.js";

function logAuthDependencyFailure(stage: string, error: unknown): void {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  const prismaCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^P\d{4}$/.test(error.code)
      ? error.code
      : undefined;

  console.error("[KlarySmart auth]", {
    event: "dependency_failure",
    stage,
    errorName,
    ...(prismaCode ? { prismaCode } : {}),
  });
}

export type MembershipStatus = "INVITED" | "ACTIVE" | "SUSPENDED" | "LEFT";
export type OrganizationStatus = "ACTIVE" | "SUSPENDED" | "ARCHIVED";

export interface LoginIdentity {
  userId: string;
  email: string;
  passwordHash: string;
  organizationId: string;
  membershipId: string;
  membershipStatus: MembershipStatus;
  organizationStatus: OrganizationStatus;
}

export interface StoredSession {
  id: string;
  userId: string;
  organizationId: string;
  membershipId: string;
  expiresAt: Date;
  lastSeenAt: Date;
  revokedAt: Date | null;
  membershipStatus: MembershipStatus;
  organizationStatus: OrganizationStatus;
}

export interface AuthRepository {
  findLoginIdentity(email: string, organizationSlug: string): Promise<LoginIdentity | null>;
  createSession(input: {
    tokenHash: string;
    userId: string;
    organizationId: string;
    membershipId: string;
    createdAt: Date;
    expiresAt: Date;
    lastSeenAt: Date;
  }): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  touchSession(sessionId: string, at: Date): Promise<void>;
  revokeSessionByTokenHash(tokenHash: string, at: Date): Promise<void>;
}

export interface LoginRateLimiter {
  // Must be backed by shared storage in multi-process deployments; errors fail closed.
  consume(key: string): Promise<boolean>;
}

export interface AuthPrincipal {
  userId: string;
  organizationId: string;
  membershipId: string;
  sessionId: string;
}

export interface LoginResult {
  token: string;
  expiresAt: Date;
  principal: Omit<AuthPrincipal, "sessionId">;
}

export class AuthenticationError extends Error {
  constructor() {
    super("Identifiants invalides ou accès à cet établissement indisponible.");
    this.name = "AuthenticationError";
  }
}

export class AuthenticationUnavailableError extends Error {
  constructor() {
    super("Le service d'authentification est temporairement indisponible.");
    this.name = "AuthenticationUnavailableError";
  }
}

export class AuthService {
  private readonly sessionLifetimeMs = 12 * 60 * 60 * 1000;
  private readonly idleLifetimeMs = 30 * 60 * 1000;

  constructor(
    private readonly repository: AuthRepository,
    private readonly rateLimiter: LoginRateLimiter,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async login(input: {
    email: string;
    organizationSlug: string;
    password: string;
  }): Promise<LoginResult> {
    const email = input.email.trim().toLowerCase();
    const organizationSlug = input.organizationSlug.trim().toLowerCase();
    if (
      email.length === 0 ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(organizationSlug) ||
      typeof input.password !== "string" ||
      input.password.length === 0 ||
      Buffer.byteLength(input.password, "utf8") > 1024
    ) throw new AuthenticationError();

    let allowed: boolean;
    try {
      allowed = await this.rateLimiter.consume(hashRateLimitKey(email, organizationSlug));
    } catch (error) {
      logAuthDependencyFailure("rate_limit", error);
      throw new AuthenticationUnavailableError();
    }
    if (!allowed) throw new AuthenticationError();

    let identity: LoginIdentity | null;
    try {
      identity = await this.repository.findLoginIdentity(email, organizationSlug);
    } catch (error) {
      logAuthDependencyFailure("identity_lookup", error);
      throw new AuthenticationUnavailableError();
    }

    let passwordMatches: boolean;
    try {
      passwordMatches = await verifyPasswordOrDummy(input.password, identity?.passwordHash ?? null);
    } catch (error) {
      logAuthDependencyFailure("password_verification", error);
      throw new AuthenticationUnavailableError();
    }

    if (
      !identity ||
      !passwordMatches ||
      identity.membershipStatus !== "ACTIVE" ||
      identity.organizationStatus !== "ACTIVE"
    ) throw new AuthenticationError();

    const now = this.clock();
    const expiresAt = new Date(now.getTime() + this.sessionLifetimeMs);
    const token = createSessionToken();

    try {
      await this.repository.createSession({
        tokenHash: hashSessionToken(token),
        userId: identity.userId,
        organizationId: identity.organizationId,
        membershipId: identity.membershipId,
        createdAt: now,
        expiresAt,
        lastSeenAt: now,
      });
    } catch (error) {
      logAuthDependencyFailure("session_creation", error);
      throw new AuthenticationUnavailableError();
    }

    return {
      token,
      expiresAt,
      principal: {
        userId: identity.userId,
        organizationId: identity.organizationId,
        membershipId: identity.membershipId,
      },
    };
  }

  async authenticate(token: string): Promise<AuthPrincipal | null> {
    if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) return null;

    let session: StoredSession | null;
    try {
      session = await this.repository.findSessionByTokenHash(hashSessionToken(token));
    } catch (error) {

      logAuthDependencyFailure("session_lookup", error);

      throw new AuthenticationUnavailableError();

    }
    if (!session || session.revokedAt) return null;

    const now = this.clock();
    const idleExpired = now.getTime() - session.lastSeenAt.getTime() > this.idleLifetimeMs;
    const absolutelyExpired = session.expiresAt.getTime() <= now.getTime();
    const membershipInactive = session.membershipStatus !== "ACTIVE";
    const organizationInactive = session.organizationStatus !== "ACTIVE";

    if (idleExpired || absolutelyExpired || membershipInactive || organizationInactive) {
      try {
        await this.repository.revokeSessionByTokenHash(hashSessionToken(token), now);
      } catch (error) {

        logAuthDependencyFailure("session_revocation", error);

        throw new AuthenticationUnavailableError();

      }
      return null;
    }

    try {
      await this.repository.touchSession(session.id, now);
    } catch (error) {

      logAuthDependencyFailure("session_touch", error);

      throw new AuthenticationUnavailableError();

    }

    return {
      userId: session.userId,
      organizationId: session.organizationId,
      membershipId: session.membershipId,
      sessionId: session.id,
    };
  }

  async logout(token: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) return;
    try {
      await this.repository.revokeSessionByTokenHash(hashSessionToken(token), this.clock());
    } catch (error) {

      logAuthDependencyFailure("logout_session_revocation", error);

      throw new AuthenticationUnavailableError();

    }
  }
}
