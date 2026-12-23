import assert from "node:assert/strict";
import { test } from "node:test";
import { processSyncInboxBatch } from "../src/sync/worker.js";
import { studentIdentificationCode } from "../src/sync/student-code.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const organizationId = "10000000-0000-4000-8000-000000000001";
const operationId = "50000000-0000-4000-8000-000000000001";
const deviceId = "70000000-0000-4000-8000-000000000001";
const membershipId = "40000000-0000-4000-8000-000000000001";
const studentId = "60000000-0000-4000-8000-000000000001";

function fixture(options: { operationKind?: "CREATE" | "UPDATE" | "DELETE"; aggregateType?: string; sequence?: number; baseVersion?: number; active?: boolean; granted?: boolean; payload?: unknown; duplicateAdmission?: boolean; casMiss?: boolean } = {}) {
  const sql: string[] = [];
  const values: unknown[][] = [];
  let pending = true;
  let inserted = 0;
  let status: string | null = null;
  const operation = {
    id: operationId, idempotencyKey: "80000000-0000-4000-8000-000000000001", payloadHash: "a".repeat(64), organizationId, deviceId, membershipId,
    actorUserId: "30000000-0000-4000-8000-000000000001",
    deviceActive: options.active !== false, membershipActive: options.active !== false,
    aggregateType: options.aggregateType ?? "student", aggregateId: studentId,
    operationKind: options.operationKind ?? (options.baseVersion ? "UPDATE" : "CREATE"),
    sequence: options.sequence ?? 1, baseVersion: options.baseVersion ?? 0,
    payload: options.payload ?? { studentCode: studentIdentificationCode(studentId), firstName: "Marie", lastName: "Jean" },
  };
  const tx: TenantTransaction = {
    $queryRaw: async <T>(parts: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const query = parts.join("?");
      sql.push(query); values.push(params);
      if (query.includes("set_config")) return [] as T;
      if (query.includes('FROM public."SyncInboxOperation" inbox')) return (pending ? [operation] : []) as T;
      if (query.includes('FROM public."MembershipRole"')) return [{ grantedCount: options.granted === false ? 0 : 1 }] as T;
      if (query.includes('UPDATE public."Student" SET')) return (options.casMiss ? [] : [{ syncVersion: operation.baseVersion + 1 }]) as T;
      if (query.includes('FROM public."Student"') && query.includes('"studentCode"')) return (options.duplicateAdmission ? [{ id: studentId }] : []) as T;
      if (query.includes('FROM public."Student"') && query.includes('"id" = ?')) return [] as T;
      if (query.includes('FROM public."Campus"')) return [{ id: "campus" }] as T;
      if (query.includes('INSERT INTO public."Student"')) { inserted++; return [] as T; }
      if (query.includes('UPDATE public."SyncInboxOperation" SET "status"')) {
        status = query.includes("'COMPLETED'") ? "COMPLETED" : "FAILED"; pending = false; return [] as T;
      }
      if (query.includes('INSERT INTO public."SyncOperation"') || query.includes('INSERT INTO public."SyncChange"') || query.includes('INSERT INTO public."AuditEvent"')) return [] as T;
      throw new Error("Unexpected SQL: " + query);
    },
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx),
  };
  return { database, sql, values, get inserted() { return inserted; }, get status() { return status; } };
}

test("worker applies a valid student creation atomically and audits it", async () => {
  const f = fixture();
  const result = await processSyncInboxBatch(f.database, organizationId, 1);
  assert.deepEqual(result, { processed: 1, applied: 1, failed: 0 });
  assert.equal(f.inserted, 1);
  assert.equal(f.status, "COMPLETED");
  assert.ok(f.sql.some((query) => query.includes("FOR UPDATE OF inbox SKIP LOCKED")));
  assert.ok(f.sql.some((query) => query.includes('INSERT INTO public."AuditEvent"')));
  assert.ok(f.sql.some((query) => query.includes('INSERT INTO public."SyncOperation"')));
  assert.ok(f.sql.some((query) => query.includes('INSERT INTO public."SyncChange"')));
  const insert = f.sql.findIndex((query) => query.includes('INSERT INTO public."Student"'));
  assert.ok(f.values[insert].includes(studentId));
  assert.ok(f.values[insert].includes(organizationId));
});

test("worker rejects unknown aggregates without touching business tables", async () => {
  const f = fixture({ aggregateType: "payments" });
  const result = await processSyncInboxBatch(f.database, organizationId, 1);
  assert.deepEqual(result, { processed: 1, applied: 0, failed: 1 });
  assert.equal(f.inserted, 0);
  assert.equal(f.status, "FAILED");
});

test("worker fails closed when device is revoked or permission was removed", async () => {
  const revoked = fixture({ active: false });
  assert.deepEqual(await processSyncInboxBatch(revoked.database, organizationId, 1), { processed: 1, applied: 0, failed: 1 });
  assert.equal(revoked.inserted, 0);

  const denied = fixture({ granted: false });
  assert.deepEqual(await processSyncInboxBatch(denied.database, organizationId, 1), { processed: 1, applied: 0, failed: 1 });
  assert.equal(denied.inserted, 0);
});

test("assessment worker requires both grade permissions for complete roster upserts", async () => {
  const f = fixture({
    aggregateType: "assessment",
    operationKind: "UPDATE",
    sequence: 2,
    baseVersion: 1,
    payload: { grades: [{ enrollmentId: studentId, points: 15, comment: null }] },
  });
  // The fixture grants only one permission; a complete grade upsert needs both.
  assert.deepEqual(await processSyncInboxBatch(f.database, organizationId, 1), {
    processed: 1, applied: 0, failed: 1,
  });
  assert.equal(f.status, "FAILED");
  assert.equal(f.sql.some(query => query.includes('INSERT INTO public."Grade"')), false);
});

test("worker rejects stale versions, invalid payloads and duplicate student codes", async () => {
  for (const options of [
    { sequence: 2 },
    { baseVersion: 1 },
    { payload: { studentCode: studentIdentificationCode(studentId), firstName: "", lastName: "Jean" } },
    { payload: { studentCode: "KLS-23456789", firstName: "Marie", lastName: "Jean" } },
    { duplicateAdmission: true },
  ]) {
    const f = fixture(options);
    assert.deepEqual(await processSyncInboxBatch(f.database, organizationId, 1), { processed: 1, applied: 0, failed: 1 });
    assert.equal(f.inserted, 0);
  }
});

test("worker validates tenant and batch bounds", async () => {
  const f = fixture();
  await assert.rejects(() => processSyncInboxBatch(f.database, "not-a-uuid", 1));
  await assert.rejects(() => processSyncInboxBatch(f.database, organizationId, 26));
});


test("worker applies a student update with compare-and-swap and publishes the incremented version", async () => {
  const f = fixture({ operationKind: "UPDATE", baseVersion: 1, sequence: 2 });
  const result = await processSyncInboxBatch(f.database, organizationId, 1);
  assert.deepEqual(result, { processed: 1, applied: 1, failed: 0 });
  const update = f.sql.findIndex((query) => query.includes('UPDATE public."Student" SET'));
  assert.ok(update >= 0);
  assert.ok(f.sql[update].includes('"syncVersion" = ?'));
  assert.ok(f.sql[update].includes('"deletedAt" IS NULL'));
  const change = f.sql.findIndex((query) => query.includes('INSERT INTO public."SyncChange"'));
  assert.ok(change >= 0);
  assert.ok(f.values[change].includes(2));
});

test("worker records a minimal PII-free tombstone in the same transaction as logical deletion", async () => {
  const f = fixture({ operationKind: "DELETE", baseVersion: 1, sequence: 2, payload: {} });
  const result = await processSyncInboxBatch(f.database, organizationId, 1);
  assert.deepEqual(result, { processed: 1, applied: 1, failed: 0 });
  const deletion = f.sql.findIndex((query) => query.includes('UPDATE public."Student" SET') && query.includes('"deletedAt" = now()'));
  const tombstone = f.sql.findIndex((query) => query.includes("'tombstone'"));
  assert.ok(deletion >= 0);
  assert.ok(tombstone > deletion);
  assert.ok(f.sql[tombstone].includes("'id'"));
  assert.ok(!f.sql[tombstone].includes("firstName"));
  assert.ok(!f.sql[tombstone].includes("admissionNumber"));
  assert.equal(f.status, "COMPLETED");
});

test("worker rejects a stale student update without publishing a change", async () => {
  const f = fixture({ baseVersion: 1, sequence: 2, casMiss: true });
  const result = await processSyncInboxBatch(f.database, organizationId, 1);
  assert.deepEqual(result, { processed: 1, applied: 0, failed: 1 });
  assert.equal(f.sql.some((query) => query.includes('INSERT INTO public."SyncChange"')), false);
  assert.equal(f.status, "FAILED");
});

test("worker converts a legacy pending CREATE payload to the UUID-derived student code", async () => {
  const f = fixture({ payload: { admissionNumber: "OLD-2026-01", firstName: "Marie", lastName: "Jean" } });
  const result = await processSyncInboxBatch(f.database, organizationId, 1);
  assert.deepEqual(result, { processed: 1, applied: 1, failed: 0 });
  const insert = f.sql.findIndex((query) => query.includes('INSERT INTO public."Student"'));
  assert.ok(insert >= 0);
  assert.ok(f.values[insert].includes(studentIdentificationCode(studentId)));
  assert.ok(!f.sql[insert].includes("admissionNumber"));
});

test("worker converts a legacy pending UPDATE payload without changing the student UUID or code", async () => {
  const f = fixture({
    operationKind: "UPDATE",
    baseVersion: 1,
    sequence: 2,
    payload: { admissionNumber: "OLD-2026-01", firstName: "Marie-Claire", lastName: "Jean" },
  });
  const result = await processSyncInboxBatch(f.database, organizationId, 1);
  assert.deepEqual(result, { processed: 1, applied: 1, failed: 0 });
  const update = f.sql.findIndex((query) => query.includes('UPDATE public."Student" SET'));
  assert.ok(update >= 0);
  assert.ok(f.values[update].includes(studentIdentificationCode(studentId)));
  assert.ok(f.values[update].includes(studentId));
  const change = f.sql.findIndex((query) => query.includes('INSERT INTO public."SyncChange"'));
  assert.ok(change >= 0);
  assert.ok(f.values[change].includes(studentIdentificationCode(studentId)));
  assert.equal(f.status, "COMPLETED");
});

test("worker accepts a valid ISO date in a student payload", async () => {
  const f = fixture({
    payload: { studentCode: studentIdentificationCode(studentId), firstName: "Marie", lastName: "Jean", dateOfBirth: "2015-06-12" },
  });
  assert.deepEqual(await processSyncInboxBatch(f.database, organizationId, 1), {
    processed: 1, applied: 1, failed: 0,
  });
});
