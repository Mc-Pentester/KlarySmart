import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncPushHandler } from "../src/sync/push.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal: AuthPrincipal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};
const deviceId = "70000000-0000-4000-8000-000000000001";
const operation: { idempotencyKey: string; aggregateType: string; aggregateId: string; operationKind: "CREATE" | "UPDATE" | "DELETE"; sequence: number; baseVersion: number; payload: Record<string, unknown> } = {
  idempotencyKey: "80000000-0000-4000-8000-000000000001",
  aggregateType: "student",
  aggregateId: "60000000-0000-4000-8000-000000000001",
  operationKind: "CREATE",
  sequence: 1,
  baseVersion: 0,
  payload: { firstName: "Marie", lastName: "Jean" },
};

type Stored = {
  id: string; payloadHash: string; aggregateType: string; aggregateId: string; operationKind: "CREATE" | "UPDATE" | "DELETE";
  sequence: number; baseVersion: number; status: string; idempotencyKey: string;
};
function fixture(options: { allowed?: boolean; deviceActive?: boolean; registeredDeviceId?: string; recentCount?: number; initial?: Stored[] } = {}) {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const stored = [...(options.initial ?? [])];
  let inserts = 0;
  const tx: TenantTransaction = {
    $queryRaw: async <T>(parts: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const sql = parts.join("?");
      queries.push(sql);
      values.push(params);
      if (sql.includes("set_config") || sql.includes("pg_advisory_xact_lock")) return [] as T;
      if (sql.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
      if (sql.includes('FROM public."MembershipRole"')) return [{ grantedCount: options.allowed === false ? 0 : 1 }] as T;
      if (sql.includes('FROM public."Device"') && sql.includes('"revokedAt" IS NULL')) {
        return (options.deviceActive === false ? [] : [{ id: options.registeredDeviceId ?? deviceId }]) as T;
      }
      if (sql.includes('COUNT(*)::int AS count') && sql.includes('FROM public."SyncInboxOperation"')) return [{ count: options.recentCount ?? 0 }] as T;
      if (sql.includes('FROM public."SyncInboxOperation"') && sql.includes('"idempotencyKey" = ?')) {
        return stored.filter((row) => row.idempotencyKey === params[2]) as T;
      }
      if (sql.includes('FROM public."SyncInboxOperation"') && sql.includes('"aggregateType" = ?')) {
        return stored.filter((row) => row.aggregateType === params[1] &&
          row.aggregateId === params[2] && row.sequence === params[3]).map((row) => ({ id: row.id })) as T;
      }
      if (sql.includes('INSERT INTO public."SyncInboxOperation"')) {
        inserts++;
        const row: Stored = {
          id: String(params[0]), payloadHash: String(params[9]), aggregateType: String(params[4]),
          aggregateId: String(params[5]), sequence: Number(params[6]), baseVersion: Number(params[7]), operationKind: String(params[8]) as Stored["operationKind"],
          status: "PENDING", idempotencyKey: String(params[3]),
        };
        stored.push(row);
        return [{ id: row.id }] as T;
      }
      if (sql.includes('INSERT INTO public."AuditEvent"') || sql.includes('UPDATE public."Device" SET "lastSeenAt"')) return [] as T;
      throw new Error("Unexpected SQL: " + sql);
    },
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx),
  };
  const auth = { async authenticate() { return principal; } };
  return { handler: createSyncPushHandler(auth, database), queries, values, stored, get inserts() { return inserts; } };
}

function request(body: unknown, origin = "https://school.example.test") {
  return new Request("https://school.example.test/api/school/sync/push", {
    method: "POST",
    headers: {
      Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}
function pushBody(operations = [operation], targetDeviceId = deviceId) { return { deviceId: targetDeviceId, operations }; }

test("authenticated push stores pending operations under the session tenant and registered device", async () => {
  const f = fixture();
  const response = await f.handler(request(pushBody()));
  assert.equal(response.status, 202);
  const result = await response.json() as { accepted: number; operations: Array<{ status: string; duplicate: boolean }> };
  assert.equal(result.accepted, 1);
  assert.equal(result.operations[0].status, "PENDING");
  assert.equal(result.operations[0].duplicate, false);
  assert.equal(f.inserts, 1);
  const insertIndex = f.queries.findIndex((sql) => sql.includes('INSERT INTO public."SyncInboxOperation"'));
  assert.ok(f.values[insertIndex].includes(principal.organizationId));
  assert.ok(f.values[insertIndex].includes(deviceId));
  assert.ok(f.queries.some((sql) => sql.includes('INSERT INTO public."AuditEvent"')));
  assert.ok(f.queries.some((sql) => sql.includes('UPDATE public."Device" SET "lastSeenAt"')));
  const lockQueries = f.queries.filter((sql) => sql.includes("pg_advisory_xact_lock"));
  assert.equal(lockQueries.length, 3);
  for (const query of lockQueries) {
    assert.match(query, /SELECT 1 AS "locked" FROM \(SELECT pg_advisory_xact_lock/);
  }
  const idemIndex = f.queries.findIndex((sql) => sql.includes('FROM public."SyncInboxOperation"') && sql.includes('"idempotencyKey" = ?'));
  assert.ok(idemIndex >= 0);
  assert.ok(f.values[idemIndex].includes(deviceId));
});

test("idempotent retry returns the existing inbox operation without another insert", async () => {
  const existing: Stored = {
    id: "50000000-0000-4000-8000-000000000001", payloadHash: "d8a9a6a9c7e4d4b7c7bba4c8a6c0a3a7d9a2f6f4a0b8c2d6e4f8a0b2c4d6e8f0",
    aggregateType: operation.aggregateType, aggregateId: operation.aggregateId, operationKind: operation.operationKind, sequence: 1,
    baseVersion: 0, status: "PENDING", idempotencyKey: operation.idempotencyKey,
  };
  // Obtain the canonical hash through a first request, then retry against the persisted row.
  const first = fixture();
  const firstResponse = await first.handler(request(pushBody()));
  assert.equal(firstResponse.status, 202);
  const hash = first.stored[0].payloadHash;
  const second = fixture({ initial: [{ ...existing, payloadHash: hash }] });
  const response = await second.handler(request(pushBody()));
  assert.equal(response.status, 202);
  assert.equal(second.inserts, 0);
  const result = await response.json() as { operations: Array<{ duplicate: boolean; status: string }> };
  assert.equal(result.operations[0].duplicate, true);
  assert.equal(result.operations[0].status, "PENDING");
});

test("idempotent retries report the final server operation status", async () => {
  const seed = fixture();
  await seed.handler(request(pushBody()));
  const original = seed.stored[0];
  for (const status of ["COMPLETED", "FAILED"]) {
    const retry = fixture({ initial: [{ ...original, status }] });
    const response = await retry.handler(request(pushBody()));
    assert.equal(response.status, 202);
    const result = await response.json() as { operations: Array<{ status: string; duplicate: boolean }> };
    assert.equal(result.operations[0].status, status);
    assert.equal(result.operations[0].duplicate, true);
    assert.equal(retry.inserts, 0);
  }
});

test("reusing an idempotency key with changed payload returns conflict", async () => {
  const first = fixture();
  await first.handler(request(pushBody()));
  const existing = first.stored[0];
  const second = fixture({ initial: [existing] });
  const response = await second.handler(request(pushBody([{ ...operation, payload: { firstName: "Different" } }])));
  assert.equal(response.status, 409);
  assert.equal(second.inserts, 0);
});

test("aggregate sequence reuse under another key returns conflict", async () => {
  const first = fixture();
  await first.handler(request(pushBody()));
  const second = fixture({ initial: first.stored });
  const response = await second.handler(request(pushBody([{ ...operation, idempotencyKey: "80000000-0000-4000-8000-000000000002" }])));
  assert.equal(response.status, 409);
  assert.equal(second.inserts, 0);
});

test("invalid batches, oversized payloads, cross-origin writes and inactive devices are rejected", async () => {
  assert.equal((await fixture().handler(request({ ...pushBody(), unexpected: true }))).status, 400);
  assert.equal((await fixture().handler(request(pushBody([{ ...operation, sequence: 0 }])))).status, 400);
  assert.equal((await fixture().handler(request(pushBody([{ ...operation, operationKind: "DELETE", payload: { note: "not empty" } }])))).status, 400);
  assert.equal((await fixture().handler(request(pushBody([{ ...operation, operationKind: "UPDATE", baseVersion: 1, sequence: 3 }])))).status, 400);
  assert.equal((await fixture().handler(request(pushBody([{ ...operation, sequence: 2_147_483_648 }])))).status, 400);
  assert.equal((await fixture().handler(request(pushBody([{ ...operation, baseVersion: 2_147_483_648 }])))).status, 400);
  assert.equal((await fixture().handler(request(pushBody([{ ...operation, payload: { note: "x".repeat(70_000) } }])))).status, 400);
  assert.equal((await fixture().handler(request(pushBody(), "https://attacker.example"))).status, 403);
  const revoked = await fixture({ deviceActive: false }).handler(request(pushBody()));
  assert.equal(revoked.status, 403);
  assert.equal((await revoked.json() as { code: string }).code, "DEVICE_REVOKED");
});

test("permission is checked before any push is stored", async () => {
  const f = fixture({ allowed: false });
  const response = await f.handler(request(pushBody()));
  assert.equal(response.status, 403);
  assert.equal(f.inserts, 0);
});


test("per-device push rate limit rejects new operations without blocking idempotent retries", async () => {
  const limited = fixture({ recentCount: 250 });
  const response = await limited.handler(request(pushBody()));
  assert.equal(response.status, 429);
  assert.equal(limited.inserts, 0);

  const seed = fixture();
  const seedResponse = await seed.handler(request(pushBody()));
  assert.equal(seedResponse.status, 202);
  const retry = fixture({ recentCount: 250, initial: seed.stored });
  const retryResponse = await retry.handler(request(pushBody()));
  assert.equal(retryResponse.status, 202);
  assert.equal(retry.inserts, 0);
  const result = await retryResponse.json() as { operations: Array<{ duplicate: boolean }> };
  assert.equal(result.operations[0].duplicate, true);
});


test("a second device cannot reuse an aggregate sequence already accepted from another device", async () => {
  const firstDeviceOperation: Stored = {
    id: "50000000-0000-4000-8000-000000000099",
    payloadHash: "d8a9a6a9c7e4d4b7c7bba4c8a6c0a3a7d9a2f6f4a0b8c2d6e4f8a0b2c4d6e8f0",
    aggregateType: operation.aggregateType,
    aggregateId: operation.aggregateId,
    operationKind: operation.operationKind,
    sequence: operation.sequence,
    baseVersion: operation.baseVersion,
    status: "PENDING",
    idempotencyKey: "80000000-0000-4000-8000-000000000099",
  };
  const secondDeviceId = "70000000-0000-4000-8000-000000000002";
  const secondDeviceOperation = {
    ...operation,
    idempotencyKey: "80000000-0000-4000-8000-000000000098",
  };
  const f = fixture({ registeredDeviceId: secondDeviceId, initial: [firstDeviceOperation] });
  const response = await f.handler(request(pushBody([secondDeviceOperation], secondDeviceId)));
  assert.equal(response.status, 409);
  assert.equal((await response.json() as { code: string }).code, "AGGREGATE_SEQUENCE_REUSED");
  assert.equal(f.inserts, 0);

  const sequenceQuery = f.queries.find((sql) =>
    sql.includes('FROM public."SyncInboxOperation"') && sql.includes('"aggregateType" = ?'));
  assert.ok(sequenceQuery);
  assert.match(sequenceQuery, /"organizationId" = \?::uuid/);
  assert.doesNotMatch(sequenceQuery, /"deviceId" = \?/,
    "aggregate sequence uniqueness must span devices within the same tenant");
});


test("push scopes device, idempotency, aggregate sequence, rate limit and writes to the authenticated tenant", async () => {
  const f = fixture();
  const response = await f.handler(request(pushBody()));
  assert.equal(response.status, 202);

  const scopedQueries = [
    'FROM public."Device"',
    'FROM public."SyncInboxOperation"\\n      WHERE "organizationId"',
    'FROM public."SyncInboxOperation"\\n      WHERE "organizationId"',
    'COUNT(*)::int AS count',
    'INSERT INTO public."SyncInboxOperation"',
  ];
  for (const fragment of scopedQueries) {
    const index = f.queries.findIndex((sql) => sql.includes(fragment));
    assert.ok(index >= 0, `expected tenant-scoped query containing ${fragment}`);
    assert.match(f.queries[index], /"organizationId" = \\?/);
    assert.ok(f.values[index].includes(principal.organizationId),
      `query containing ${fragment} must bind the authenticated organization`);
  }

  const deviceQuery = f.queries.find((sql) => sql.includes('FROM public."Device"'));
  assert.match(deviceQuery ?? "", /"membershipId" = \\?/);
  const insertIndex = f.queries.findIndex((sql) => sql.includes('INSERT INTO public."SyncInboxOperation"'));
  assert.ok(f.values[insertIndex].includes(deviceId));
});
