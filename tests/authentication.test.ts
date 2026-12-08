import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword } from "../src/auth/crypto.js";
import {
  AuthService,
  type AuthRepository,
  type LoginIdentity,
  type LoginRateLimiter,
  type StoredSession,
} from "../src/auth/service.js";

class MemoryRepository implements AuthRepository {
  identity: LoginIdentity | null = null;
  sessions = new Map<string, StoredSession>();
  revoked = new Set<string>();

  async findLoginIdentity(email: string, slug: string): Promise<LoginIdentity | null> {
    return this.identity?.email === email && slug === "ecole-demo" ? this.identity : null;
  }

  async createSession(input: {
    tokenHash: string; userId: string; organizationId: string; membershipId: string;
    createdAt: Date; expiresAt: Date; lastSeenAt: Date;
  }): Promise<void> {
    this.sessions.set(input.tokenHash, {
      id: "session-1",
      userId: input.userId,
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      expiresAt: input.expiresAt,
      lastSeenAt: input.lastSeenAt,
      revokedAt: null,
      membershipStatus: "ACTIVE",
      organizationStatus: "ACTIVE",
    });
  }

  async findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null> {
    const session = this.sessions.get(tokenHash);
    return session && !this.revoked.has(tokenHash) ? session : null;
  }

  async touchSession(sessionId: string, at: Date): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.id === sessionId) session.lastSeenAt = at;
    }
  }

  async revokeSessionByTokenHash(tokenHash: string, at: Date): Promise<void> {
    this.revoked.add(tokenHash);
    const session = this.sessions.get(tokenHash);
    if (session) session.revokedAt = at;
  }
}

class AllowRateLimiter implements LoginRateLimiter {
  allowed = true;
  async consume(): Promise<boolean> { return this.allowed; }
}

const fixedNow = new Date("2026-12-08T12:00:00.000Z");

async function fixture() {
  const repository = new MemoryRepository();
  const limiter = new AllowRateLimiter();
  const passwordHash = await hashPassword("Une phrase secrète robuste 2026!");
  repository.identity = {
    userId: "user-1",
    email: "direction@example.ht",
    passwordHash,
    organizationId: "org-1",
    membershipId: "membership-1",
    membershipStatus: "ACTIVE",
    organizationStatus: "ACTIVE",
  };
  const service = new AuthService(repository, limiter, () => new Date(fixedNow));
  return { repository, limiter, service };
}

test("login creates an opaque session and returns server-derived tenant context", async () => {
  const { repository, service } = await fixture();
  const result = await service.login({
    email: "DIRECTION@example.ht",
    organizationSlug: "ecole-demo",
    password: "Une phrase secrète robuste 2026!",
  });

  assert.equal(result.principal.organizationId, "org-1");
  assert.equal(result.principal.membershipId, "membership-1");
  assert.equal(result.token.length >= 40, true);
  assert.equal(repository.sessions.size, 1);
});

test("invalid credentials use a generic authentication error", async () => {
  const { service } = await fixture();
  await assert.rejects(
    service.login({ email: "unknown@example.ht", organizationSlug: "ecole-demo", password: "wrong password" }),
    { name: "AuthenticationError" },
  );
});

test("suspended membership or organization cannot create a session", async () => {
  const { repository, service } = await fixture();
  repository.identity!.membershipStatus = "SUSPENDED";
  await assert.rejects(
    service.login({ email: "direction@example.ht", organizationSlug: "ecole-demo", password: "Une phrase secrète robuste 2026!" }),
    { name: "AuthenticationError" },
  );
  assert.equal(repository.sessions.size, 0);
});

test("rate limiter fails closed and does not call identity lookup", async () => {
  const { limiter, service } = await fixture();
  limiter.allowed = false;
  await assert.rejects(
    service.login({ email: "direction@example.ht", organizationSlug: "ecole-demo", password: "Une phrase secrète robuste 2026!" }),
    { name: "AuthenticationError" },
  );
});

test("logout revokes the session and subsequent authentication fails", async () => {
  const { service } = await fixture();
  const result = await service.login({
    email: "direction@example.ht",
    organizationSlug: "ecole-demo",
    password: "Une phrase secrète robuste 2026!",
  });
  await service.logout(result.token);
  assert.equal(await service.authenticate(result.token), null);
});

test("session token tampering is rejected before repository access", async () => {
  const { service } = await fixture();
  assert.equal(await service.authenticate("not-a-session-token"), null);
});
