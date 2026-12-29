import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAttendanceSheetOperation, type AttendanceSheetInboxOperation } from "../src/sync/attendance-worker.js";
import type { TenantTransaction } from "../src/auth/tenant-context.js";

const organizationId = "10000000-0000-4000-8000-000000000001";
const sheetId = "20000000-0000-4000-8000-000000000001";
const deviceId = "30000000-0000-4000-8000-000000000001";
const actorUserId = "40000000-0000-4000-8000-000000000001";

function fixture(options: { version?: number; missing?: boolean } = {}) {
  const queries: string[] = [];
  const tx: TenantTransaction = {
    $queryRaw: async <T>(parts: TemplateStringsArray, ..._params: unknown[]): Promise<T> => {
      const query = parts.join("?");
      queries.push(query);
      if (query.includes('SELECT "syncVersion" FROM public."AttendanceSheet"')) {
        return (options.missing ? [] : [{ syncVersion: options.version ?? 3 }]) as T;
      }
      if (query.includes('UPDATE public."AttendanceSheet"')) {
        return (options.missing ? [] : [{ deletedAt: new Date("2026-12-28T12:00:00.000Z") }]) as T;
      }
      return [] as T;
    },
  };
  return { tx, queries };
}

function operation(overrides: Partial<AttendanceSheetInboxOperation> = {}) {
  return {
    id: "50000000-0000-4000-8000-000000000001",
    idempotencyKey: "attendance-delete-test",
    payloadHash: "a".repeat(64),
    organizationId,
    deviceId,
    actorUserId,
    aggregateId: sheetId,
    operationKind: "DELETE" as const,
    sequence: 4,
    baseVersion: 3,
    payload: {},
    ...overrides,
  };
}

test("attendance deletion is soft, versioned, audited and journaled as a tombstone", async () => {
  const f = fixture();
  assert.equal(await applyAttendanceSheetOperation(f.tx, operation()), null);
  assert.ok(f.queries.some(query => query.includes('UPDATE public."AttendanceSheet"') && query.includes('"deletedAt" = now()')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."AuditEvent"')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."SyncOperation"')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."SyncChange"')));
});

test("attendance deletion rejects stale versions without mutating the sheet", async () => {
  const f = fixture({ version: 2 });
  assert.equal(await applyAttendanceSheetOperation(f.tx, operation()), "ATTENDANCE_SHEET_VERSION_CONFLICT");
  assert.equal(f.queries.some(query => query.includes('UPDATE public."AttendanceSheet"')), false);
});

test("attendance deletion rejects missing sheets and malformed payloads", async () => {
  const missing = fixture({ missing: true });
  assert.equal(await applyAttendanceSheetOperation(missing.tx, operation()), "ATTENDANCE_SHEET_VERSION_CONFLICT");
  const malformed = fixture();
  assert.equal(await applyAttendanceSheetOperation(malformed.tx, operation({ payload: { classId: "unexpected" } })), "ATTENDANCE_SHEET_VERSION_CONFLICT");
  assert.equal(malformed.queries.some(query => query.includes('UPDATE public."AttendanceSheet"')), false);
});
