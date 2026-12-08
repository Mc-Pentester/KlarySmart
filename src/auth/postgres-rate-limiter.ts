import type { PrismaClient } from "@prisma/client";

type RateLimitRow = { allowed: boolean };

/**
 * Shared, atomic login throttling backed by the dedicated authentication DB role.
 * The key is a SHA-256 digest; raw email/organization identifiers are never stored.
 */
export class PostgresLoginRateLimiter {
  constructor(private readonly prisma: PrismaClient) {}

  async consume(keyHash: string): Promise<boolean> {
    if (!/^[0-9a-f]{64}$/.test(keyHash)) {
      throw new Error("Invalid login rate-limit key.");
    }
    const rows = await this.prisma.$queryRawUnsafe<RateLimitRow[]>(
      "SELECT public.auth_consume_login_attempt($1, now()) AS allowed",
      keyHash,
    );
    if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0]?.allowed !== "boolean") {
      throw new Error("Invalid login rate-limit response.");
    }
    return rows[0].allowed;
  }
}
