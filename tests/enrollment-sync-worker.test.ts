import assert from "node:assert/strict";
import { test } from "node:test";
import { processSyncInboxBatch } from "../src/sync/worker.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const organizationId = "10000000-0000-4000-8000-000000000001";
const membershipId = "40000000-0000-4000-8000-000000000001";
const deviceId = "70000000-0000-4000-8000-000000000001";
const studentId = "60000000-0000-4000-8000-000000000001";
const classId = "51000000-0000-4000-8000-000000000001";
const yearId = "50000000-0000-4000-8000-000000000001";
const enrollmentId = "53000000-0000-4000-8000-000000000001";

function fixture(options: {
  operationKind?: "CREATE" | "UPDATE" | "DELETE";
  sequence?: number;
  baseVersion?: number;
  payload?: unknown;
  granted?: boolean;
  studentExists?: boolean;
  classExists?: boolean;
  capacity?: number | null;
  enrolledCount?: number;
  existingEnrollment?: boolean;
  casMiss?: boolean;
} = {}) {
  const sql: string[] = [];
  const values: unknown[][] = [];
  let pending = true;
  let status: string | null = null;
  const operation = {
    id: "80000000-0000-4000-8000-000000000001",
    idempotencyKey: "90000000-0000-4000-8000-000000000001",
    payloadHash: "a".repeat(64),
    organizationId,
    deviceId,
    membershipId,
    actorUserId: "30000000-0000-4000-8000-000000000001",
    deviceActive: true,
    membershipActive: true,
    aggregateType: "student_enrollment",
    aggregateId: enrollmentId,
    operationKind: options.operationKind ?? (options.baseVersion ? "UPDATE" : "CREATE"),
    sequence: options.sequence ?? (options.baseVersion ? options.baseVersion + 1 : 1),
    baseVersion: options.baseVersion ?? 0,
    payload: options.payload ?? (options.baseVersion ? { status: "WITHDRAWN" } : { studentId, schoolClassId: classId }),
  };
  const enrollment = {
    id: enrollmentId, studentId, academicYearId: yearId, schoolClassId: classId,
    status: options.baseVersion ? "WITHDRAWN" : "ACTIVE", syncVersion: options.baseVersion ? options.baseVersion + 1 : 1,
    deletedAt: null, enrolledAt: "2026-08-01T00:00:00.000Z",
    withdrawnAt: options.baseVersion ? "2026-12-22T00:00:00.000Z" : null,
    createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-12-22T00:00:00.000Z",
  };
  const tx: TenantTransaction = {
    $queryRaw: async <T>(parts: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const query = parts.join("?");
      sql.push(query); values.push(params);
      if (query.includes("set_config")) return [] as T;
      if (query.includes('FROM public."SyncInboxOperation" inbox')) return (pending ? [operation] : []) as T;
      if (query.includes('FROM public."MembershipRole"')) return [{ grantedCount: options.granted === false ? 0 : 1 }] as T;
      if (query.includes("pg_advisory_xact_lock")) return [{ locked: 1 }] as T;
      if (query.includes('FROM public."Student"')) return (options.studentExists === false ? [] : [{ id: studentId }]) as T;
      if (query.includes('FROM public."SchoolClass"')) return (options.classExists === false ? [] : [{
        id: classId, academicYearId: yearId, capacity: options.capacity ?? null, enrolledCount: options.enrolledCount ?? 0,
      }]) as T;
      if (query.includes('FROM public."StudentEnrollment"') && query.includes('COUNT(*)::int AS "enrolledCount"')) {
        return [{ enrolledCount: options.enrolledCount ?? 0 }] as T;
      }
      if (query.includes('FROM public."StudentEnrollment"') && query.trimStart().startsWith("SELECT")) {
        return (options.existingEnrollment ? [{ id: "53000000-0000-4000-8000-000000000002" }] : []) as T;
      }
      if (query.includes('INSERT INTO public."StudentEnrollment"')) return [enrollment] as T;
      if (query.includes('UPDATE public."StudentEnrollment"')) return (options.casMiss ? [] : [enrollment]) as T;
      if (query.includes('UPDATE public."SyncInboxOperation" SET "status"')) {
        status = query.includes("'COMPLETED'") ? "COMPLETED" : "FAILED";
        pending = false;
        return [] as T;
      }
      if (query.includes('INSERT INTO public."AuditEvent"')) return [] as T;
      throw new Error("Unexpected SQL: " + query);
    },
    $executeRaw: async (parts: TemplateStringsArray, ...params: unknown[]) => {
      const query = parts.join("?");
      sql.push(query); values.push(params);
      return 1;
    },
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx),
  };
  return { database, sql, values, get status() { return status; } };
}

test("worker applies offline enrollment creation and journals the server version", async () => {
  const f = fixture();
  assert.deepEqual(await processSyncInboxBatch(f.database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
  assert.equal(f.status, "COMPLETED");
  const insert = f.sql.findIndex(query => query.includes('INSERT INTO public."StudentEnrollment"'));
  assert.ok(insert >= 0);
  assert.ok(f.values[insert].includes(enrollmentId));
  assert.ok(f.values[insert].includes(studentId));
  assert.ok(f.sql.some(query => query.includes('INSERT INTO public."SyncOperation"')));
  assert.ok(f.sql.some(query => query.includes('INSERT INTO public."SyncChange"')));
  assert.ok(f.sql.some(query => query.includes("'student_enrollment'")));
  const claim = f.sql.find(query => query.includes('FROM public."SyncInboxOperation" inbox'));
  assert.ok(claim?.includes('NOT EXISTS'));
  assert.ok(claim?.includes('earlier."sequence" < inbox."sequence"'));
});

test("worker applies offline enrollment withdrawal with compare-and-swap", async () => {
  const f = fixture({ operationKind: "UPDATE", baseVersion: 1, sequence: 2 });
  assert.deepEqual(await processSyncInboxBatch(f.database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
  const update = f.sql.findIndex(query => query.includes('UPDATE public."StudentEnrollment"'));
  assert.ok(update >= 0);
  assert.ok(f.sql[update].includes('"syncVersion" = "syncVersion" + 1'));
  assert.ok(f.values[update].includes(1));
  assert.equal(f.status, "COMPLETED");
  assert.ok(f.sql.some(query => query.includes('INSERT INTO public."SyncChange"')));
});

test("worker rejects enrollment writes with missing dependencies, duplicate or full class", async () => {
  for (const options of [
    { studentExists: false },
    { classExists: false },
    { existingEnrollment: true },
    { capacity: 1, enrolledCount: 1 },
  ]) {
    const f = fixture(options);
    assert.deepEqual(await processSyncInboxBatch(f.database, organizationId, 1), { processed: 1, applied: 0, failed: 1 });
    assert.equal(f.status, "FAILED");
    assert.equal(f.sql.some(query => query.includes('INSERT INTO public."StudentEnrollment"')), false);
    assert.equal(f.sql.some(query => query.includes('INSERT INTO public."SyncChange"')), false);
  }
});

test("worker rejects revoked enrollment permissions, invalid payloads and stale versions", async () => {
  for (const options of [
    { granted: false },
    { payload: { studentId: "not-a-uuid", schoolClassId: classId } },
    { operationKind: "UPDATE" as const, baseVersion: 1, sequence: 2, payload: { status: "ACTIVE" } },
    { operationKind: "UPDATE" as const, baseVersion: 1, sequence: 2, casMiss: true },
    { operationKind: "DELETE" as const, baseVersion: 1, sequence: 2, payload: {} },
  ]) {
    const f = fixture(options);
    assert.deepEqual(await processSyncInboxBatch(f.database, organizationId, 1), { processed: 1, applied: 0, failed: 1 });
    assert.equal(f.status, "FAILED");
    assert.equal(f.sql.some(query => query.includes('INSERT INTO public."SyncChange"')), false);
  }
});
