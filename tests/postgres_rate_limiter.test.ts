import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { PostgresLoginRateLimiter } from "../src/auth/postgres-rate-limiter.js";

test("rate limiter calls the shared PostgreSQL function with a hashed key", async () => {
  const calls: unknown[][] = [];
  const prisma = { async $queryRawUnsafe(...args: unknown[]) { calls.push(args); return [{ allowed: true }]; } } as unknown as PrismaClient;
  const limiter = new PostgresLoginRateLimiter(prisma);
  assert.equal(await limiter.consume("a".repeat(64)), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "SELECT public.auth_consume_login_attempt($1, now()) AS allowed");
  assert.equal(calls[0][1], "a".repeat(64));
});

test("rate limiter fails closed on database errors and malformed responses", async () => {
  const unavailable = new PostgresLoginRateLimiter({ async $queryRawUnsafe() { throw new Error("database offline"); } } as unknown as PrismaClient);
  await assert.rejects(() => unavailable.consume("b".repeat(64)));
  const malformed = new PostgresLoginRateLimiter({ async $queryRawUnsafe() { return [{ allowed: 1 }]; } } as unknown as PrismaClient);
  await assert.rejects(() => malformed.consume("c".repeat(64)));
});

test("rate limiter rejects non-SHA256 keys before database access", async () => {
  let called = false;
  const limiter = new PostgresLoginRateLimiter({ async $queryRawUnsafe() { called = true; return [{ allowed: true }]; } } as unknown as PrismaClient);
  await assert.rejects(() => limiter.consume("not-a-hash"));
  assert.equal(called, false);
});
