import type { PrismaClient } from "@prisma/client";
import type { AuthRepository, LoginIdentity, StoredSession } from "./service.js";

type LoginRow = {
  userId: string; email: string; passwordHash: string; organizationId: string;
  membershipId: string; membershipStatus: LoginIdentity["membershipStatus"];
  organizationStatus: LoginIdentity["organizationStatus"];
};
type SessionRow = {
  id: string; userId: string; organizationId: string; membershipId: string;
  expiresAt: Date; lastSeenAt: Date; revokedAt: Date | null;
  membershipStatus: StoredSession["membershipStatus"];
  organizationStatus: StoredSession["organizationStatus"];
};

/** Dedicated klarysmart_auth_service connection only; SQL parameters remain bound. */
export class PrismaAuthRepository implements AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findLoginIdentity(email: string, organizationSlug: string): Promise<LoginIdentity | null> {
    const rows = await this.prisma.$queryRawUnsafe<LoginRow[]>(
      "SELECT * FROM public.auth_find_login_identity($1, $2)", email, organizationSlug,
    );
    return rows[0] ?? null;
  }

  async createSession(input: {
    tokenHash: string; userId: string; organizationId: string; membershipId: string;
    createdAt: Date; expiresAt: Date; lastSeenAt: Date;
  }): Promise<void> {
    // The function returns PostgreSQL void. Select a supported scalar instead
    // so Prisma never attempts to deserialize the void result.
    await this.prisma.$queryRawUnsafe<number[]>(
      `SELECT 1
       FROM (
         SELECT public.auth_create_session($1, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7)
       ) AS session_creation`,
      input.tokenHash, input.userId, input.organizationId, input.membershipId,
      input.createdAt, input.expiresAt, input.lastSeenAt,
    );
  }

  async findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null> {
    const rows = await this.prisma.$queryRawUnsafe<SessionRow[]>(
      "SELECT * FROM public.auth_find_session($1)", tokenHash,
    );
    return rows[0] ?? null;
  }

  async touchSession(sessionId: string, at: Date): Promise<void> {
    await this.prisma.$queryRawUnsafe<number[]>(
      `SELECT 1
       FROM (
         SELECT public.auth_touch_session($1::uuid, $2)
       ) AS session_touch`,
      sessionId, at,
    );
  }

  async revokeSessionByTokenHash(tokenHash: string, at: Date): Promise<void> {
    await this.prisma.$queryRawUnsafe<number[]>(
      `SELECT 1
       FROM (
         SELECT public.auth_revoke_session($1, $2)
       ) AS session_revocation`,
      tokenHash, at,
    );
  }
}
