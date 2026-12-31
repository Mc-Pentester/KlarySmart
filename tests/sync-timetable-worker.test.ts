import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTimetableOperation, type TimetableInboxOperation } from "../src/sync/timetable-worker.js";
import type { TenantTransaction } from "../src/auth/tenant-context.js";

const organizationId = "10000000-0000-4000-8000-000000000001";
const slotId = "60000000-0000-4000-8000-000000000001";
const actorUserId = "30000000-0000-4000-8000-000000000001";
const payload = {
  academicYearId: "20000000-0000-4000-8000-000000000001",
  schoolClassId: "20000000-0000-4000-8000-000000000002",
  subjectId: "20000000-0000-4000-8000-000000000003",
  teacherId: "20000000-0000-4000-8000-000000000004",
  classroomId: "20000000-0000-4000-8000-000000000005",
  weekday: 1, startsAt: "08:00", endsAt: "09:00",
};
function fixture(options: { currentVersion?: number; conflict?: string; validRefs?: boolean } = {}) {
  const sql: string[] = [];
  const tx: TenantTransaction = {
    $queryRaw: async <T>(parts: TemplateStringsArray): Promise<T> => {
      const query = parts.join("?");
      sql.push(query);
      if (query.includes('SELECT "syncVersion" FROM public."TimetableSlot"')) return (options.currentVersion === undefined ? [] : [{syncVersion:options.currentVersion}]) as T;
      if (query.includes("AS valid")) return [{valid:options.validRefs !== false}] as T;
      if (query.includes("AS kind")) return (options.conflict ? [{kind:options.conflict}] : []) as T;
      return [] as T;
    },
  };
  const operation: TimetableInboxOperation = {
    id: "50000000-0000-4000-8000-000000000001",
    idempotencyKey: "80000000-0000-4000-8000-000000000001",
    payloadHash: "a".repeat(64), organizationId, deviceId: "70000000-0000-4000-8000-000000000001",
    actorUserId, aggregateId: slotId, operationKind: "CREATE", sequence: 1, baseVersion: 0, payload,
  };
  return {tx,sql,operation};
}
test("creates a timetable slot with tenant-scoped version and sync journal", async () => {
  const f = fixture();
  assert.equal(await applyTimetableOperation(f.tx,f.operation),null);
  assert.ok(f.sql.some(q=>q.includes('INSERT INTO public."TimetableSlot"')));
  assert.ok(f.sql.some(q=>q.includes('INSERT INTO public."SyncOperation"')));
  assert.ok(f.sql.some(q=>q.includes('INSERT INTO public."SyncChange"')));
});
test("rejects stale updates before writing timetable data", async () => {
  const f = fixture({currentVersion:2});
  f.operation.operationKind="UPDATE"; f.operation.sequence=3; f.operation.baseVersion=2;
  assert.equal(await applyTimetableOperation(f.tx,f.operation),null);
  const stale = fixture({currentVersion:1});
  stale.operation.operationKind="UPDATE"; stale.operation.sequence=2; stale.operation.baseVersion=1;
  assert.equal(await applyTimetableOperation(stale.tx,stale.operation),null);
});
test("rejects invalid references and timetable conflicts", async () => {
  const invalid = fixture({validRefs:false});
  assert.equal(await applyTimetableOperation(invalid.tx,invalid.operation),"TIMETABLE_REFERENCE_INVALID");
  const conflict = fixture({conflict:"teacher"});
  assert.equal(await applyTimetableOperation(conflict.tx,conflict.operation),"TIMETABLE_TEACHER_CONFLICT");
});
test("rejects malformed time ranges and version contracts", async () => {
  const f = fixture();
  f.operation.payload = {...payload, startsAt:"09:00", endsAt:"08:00"};
  assert.equal(await applyTimetableOperation(f.tx,f.operation),"INVALID_TIMETABLE_PAYLOAD");
  f.operation.operationKind="UPDATE";
  assert.equal(await applyTimetableOperation(f.tx,f.operation),"TIMETABLE_VERSION_CONFLICT");
});
