import assert from "node:assert/strict";
import { test } from "node:test";
import { createAttendanceRouteHandlers } from "../src/school/attendance.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";
const principal: AuthPrincipal = { userId: "30000000-0000-4000-8000-000000000001", organizationId: "10000000-0000-4000-8000-000000000001", membershipId: "40000000-0000-4000-8000-000000000001", sessionId: "90000000-0000-4000-8000-000000000001" };
const classId = "70000000-0000-4000-8000-000000000001";
const enrollmentId = "a0000000-0000-4000-8000-000000000001";
const date = "2026-12-10";
function fixture(rosterIds: string[] = [enrollmentId]) {
  const queries: string[] = []; const values: unknown[][] = []; let saved = false; let currentStatus = "PRESENT";
  const tx: TenantTransaction = { $queryRaw: async <T>(strings: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
    const query = strings.join("?"); queries.push(query); values.push(params);
    if (query.includes("set_config")) return [] as T;
    if (query.includes('INSERT INTO public."AttendanceSheet"') || query.includes('UPDATE public."AttendanceSheet"')) return [{ id: "e0000000-0000-4000-8000-000000000001" }] as T;
    if (query.includes('FROM public."AttendanceSheet" sheet')) return [{ id:"e0000000-0000-4000-8000-000000000001",schoolClassId:classId,attendanceDate:date,syncVersion:1,createdAt:new Date("2026-12-10T10:00:00Z"),updatedAt:new Date("2026-12-10T10:00:00Z"),records:[{enrollmentId,status:"PRESENT",reason:null}] }] as T;
    if (query.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
    if (query.includes('FROM public."MembershipRole"')) return [{ grantedCount: 1 }] as T;
    if (query.includes('FROM public."SchoolClass" cl')) return [{ id: classId, academicYearId: "60000000-0000-4000-8000-000000000001", startsOn: "2026-09-01", endsOn: "2027-06-30" }] as T;
    if (query.includes('FROM public."StudentEnrollment" e')) return rosterIds.map(id => ({ id })) as T;
    if (query.includes('FROM public."AttendanceRecord"')) return (saved ? [{ id: "d0000000-0000-4000-8000-000000000001", enrollmentId, status: currentStatus, reason: null }] : []) as T;
    if (query.includes('INSERT INTO public."AttendanceRecord"')) { saved = true; currentStatus = String(params[4]); return [{ id: "d0000000-0000-4000-8000-000000000001" }] as T; }
    if (query.includes('UPDATE public."AttendanceRecord"')) { currentStatus = String(params[0]); return [] as T; }
    return [] as T;
  }};
  const database: TenantDatabase = { $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx) };
  return { handlers: createAttendanceRouteHandlers({ authenticate: async () => principal }, database), queries, values };
}
function request(method: string, url: string, body?: unknown, origin = "https://school.example.test") {
  return new Request(url, { method, headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: origin }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
test("attendance sheet is tenant-protected and records an initial roll call with audit events", async () => {
  const f = fixture();
  const response = await f.handlers.create(request("POST", "https://school.example.test/api/school/attendance", { classId, date, records: [{ enrollmentId, status: "PRESENT" }] }));
  assert.equal(response.status, 200);
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."AttendanceRecord"')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."AuditEvent"')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."SyncChange"')));
  const insert = f.queries.findIndex(query => query.includes('INSERT INTO public."AttendanceRecord"'));
  assert.ok(f.values[insert].includes(principal.organizationId));
});
test("attendance corrections require an existing complete sheet and create audit entries", async () => {
  const f = fixture();
  await f.handlers.create(request("POST", "https://school.example.test/api/school/attendance", { classId, date, records: [{ enrollmentId, status: "PRESENT" }] }));
  const response = await f.handlers.update(request("PATCH", "https://school.example.test/api/school/attendance", { classId, date, records: [{ enrollmentId, status: "LATE", reason: "Arrivée tardive" }] }));
  assert.equal(response.status, 200);
  assert.ok(f.queries.some(query => query.includes('UPDATE public."AttendanceRecord"')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."AuditEvent"')));
});
test("attendance rejects a duplicate student in the same submitted sheet", async () => {
  const f = fixture();
  const response = await f.handlers.create(request("POST", "https://school.example.test/api/school/attendance", { classId, date, records: [{ enrollmentId, status: "PRESENT" }, { enrollmentId, status: "ABSENT" }] }));
  assert.equal(response.status, 400);
  assert.equal(f.queries.some(query => query.includes('INSERT INTO public."AttendanceRecord"')), false);
});
test("attendance writes reject a foreign origin", async () => {
  const f = fixture();
  const response = await f.handlers.create(request("POST", "https://school.example.test/api/school/attendance", { classId, date, records: [{ enrollmentId, status: "PRESENT" }] }, "https://attacker.example"));
  assert.equal(response.status, 403);
});

test("attendance rejects an incomplete class roster on initial recording", async () => {
  const secondEnrollment = "a0000000-0000-4000-8000-000000000002";
  const f = fixture([enrollmentId, secondEnrollment]);
  const response = await f.handlers.create(request("POST", "https://school.example.test/api/school/attendance", { classId, date, records: [{ enrollmentId, status: "PRESENT" }] }));
  assert.equal(response.status, 400);
  assert.equal(f.queries.some(query => query.includes('INSERT INTO public."AttendanceRecord"')), false);
});
