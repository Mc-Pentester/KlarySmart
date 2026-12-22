import assert from "node:assert/strict";
import { test } from "node:test";
import { createClassRouteHandlers } from "../src/school/classes.js";
import { createGradeRouteHandlers } from "../src/school/grades.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal: AuthPrincipal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};
const classId = "70000000-0000-4000-8000-000000000001";
const subjectId = "50000000-0000-4000-8000-000000000001";
const yearId = "60000000-0000-4000-8000-000000000001";
const origin = "https://school.example.test";
const cookie = "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN";

type Options = { permission?: boolean; dependencies?: boolean };
function fixture(options: Options = {}) {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const opts = { permission: true, dependencies: false, ...options };
  const tx: TenantTransaction = {
    $queryRaw: async <T>(strings: TemplateStringsArray, ..._values: unknown[]): Promise<T> => {
      const q = strings.join("?");
      queries.push(q);
      values.push(_values);
      if (q.includes("set_config")) return [] as T;
      if (q.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
      if (q.includes('FROM public."MembershipRole"')) return [{ grantedCount: opts.permission ? 1 : 0 }] as T;
      if (q.includes('FROM public."SchoolClass"') && q.includes("FOR UPDATE")) {
        return [{ id: classId, syncVersion: 2, deletedAt: null }] as T;
      }
      if (q.includes('FROM public."Subject"') && q.includes("FOR UPDATE")) {
        return [{ id: subjectId, syncVersion: 3, deletedAt: null }] as T;
      }
      if (q.includes('FROM public."ClassSubject"') && q.includes("FOR UPDATE")) {
        return [{ syncVersion: 4, deletedAt: null }] as T;
      }
      if (q.includes('FROM public."Assessment"') && q.includes('AS "count"')) {
        return [{ count: opts.dependencies ? 1 : 0 }] as T;
      }
      if (q.includes('AS "enrollments"')) {
        return [{ enrollments: opts.dependencies ? 1 : 0, assessments: 0, links: 0 }] as T;
      }
      if (q.includes('AS "links"')) {
        return [{ links: opts.dependencies ? 1 : 0, assessments: 0 }] as T;
      }
      if (q.includes('UPDATE public."SchoolClass"')) {
        return [{ id: classId, syncVersion: 3, deletedAt: new Date("2026-12-21T00:00:00Z"), updatedAt: new Date("2026-12-21T00:00:00Z") }] as T;
      }
      if (q.includes('UPDATE public."Subject"')) {
        return [{ id: subjectId, syncVersion: 4, deletedAt: new Date("2026-12-21T00:00:00Z"), updatedAt: new Date("2026-12-21T00:00:00Z") }] as T;
      }
      if (q.includes('UPDATE public."ClassSubject"')) {
        return [{ schoolClassId: classId, academicYearId: yearId, subjectId, syncVersion: 5, deletedAt: new Date("2026-12-21T00:00:00Z"), updatedAt: new Date("2026-12-21T00:00:00Z") }] as T;
      }
      return [] as T;
    },
    $executeRaw: async (strings: TemplateStringsArray, ..._values: unknown[]) => {
      queries.push(strings.join("?"));
      values.push(_values);
      return 1;
    },
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx),
  };
  return {
    classes: createClassRouteHandlers({ authenticate: async () => principal }, database),
    grades: createGradeRouteHandlers({ authenticate: async () => principal }, database),
    queries,
    values,
  };
}
function request(method: string, path: string, body?: unknown) {
  return new Request(origin + path, {
    method,
    headers: { Cookie: cookie, Origin: origin, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("class deletion creates a versioned tombstone and journal entry", async () => {
  const f = fixture();
  const response = await f.classes.classDelete(request("DELETE", `/api/school/classes/${classId}`));
  assert.equal(response.status, 200);
  assert.ok(f.queries.some((q) => q.includes('UPDATE public."SchoolClass"') && q.includes('"deletedAt"=now()')));
  assert.equal(f.queries.filter((q) => q.includes('INSERT INTO public."SyncChange"')).length, 1);
  assert.equal(f.queries.filter((q) => q.includes('INSERT INTO public."AuditEvent"')).length, 1);
  const metadata = f.values.flat().find((value) => typeof value === "string" && value.includes('"tombstone"'));
  assert.deepEqual(JSON.parse(String(metadata)).tombstone, { id: classId, version: 3, deletedAt: "2026-12-21T00:00:00.000Z" });
});
test("class deletion is blocked while school history is referenced", async () => {
  const f = fixture({ dependencies: true });
  const response = await f.classes.classDelete(request("DELETE", `/api/school/classes/${classId}`));
  assert.equal(response.status, 409);
  assert.ok(!f.queries.some((q) => q.includes('UPDATE public."SchoolClass"')));
});
test("subject deletion creates a tombstone only when no links or assessments remain", async () => {
  const f = fixture();
  const response = await f.grades.subjectDelete(request("DELETE", `/api/school/subjects/${subjectId}`));
  assert.equal(response.status, 200);
  assert.ok(f.queries.some((q) => q.includes('UPDATE public."Subject"') && q.includes('"deletedAt"=now()')));
  assert.equal(f.queries.filter((q) => q.includes('INSERT INTO public."SyncChange"')).length, 1);
  assert.equal(f.queries.filter((q) => q.includes('INSERT INTO public."AuditEvent"')).length, 1);
  const metadata = f.values.flat().find((value) => typeof value === "string" && value.includes('"tombstone"'));
  assert.deepEqual(JSON.parse(String(metadata)).tombstone, { id: subjectId, version: 4, deletedAt: "2026-12-21T00:00:00.000Z" });
});
test("class-subject unlink creates a composite-identity tombstone", async () => {
  const f = fixture();
  const response = await f.grades.classSubjectDelete(request("DELETE", "/api/school/class-subjects", {
    classId, academicYearId: yearId, subjectId,
  }));
  assert.equal(response.status, 200);
  assert.ok(f.queries.some((q) => q.includes('UPDATE public."ClassSubject"') && q.includes('"deletedAt"=now()')));
  assert.equal(f.queries.filter((q) => q.includes('INSERT INTO public."SyncChange"')).length, 1);
  assert.equal(f.queries.filter((q) => q.includes('INSERT INTO public."AuditEvent"')).length, 1);
  const metadata = f.values.flat().find((value) => typeof value === "string" && value.includes('"tombstone"'));
  assert.deepEqual(JSON.parse(String(metadata)).tombstone, { id: [classId, yearId, subjectId].join(":"), version: 5, deletedAt: "2026-12-21T00:00:00.000Z" });
});
test("catalog deletion permissions fail closed", async () => {
  const f = fixture({ permission: false });
  const response = await f.classes.classDelete(request("DELETE", `/api/school/classes/${classId}`));
  assert.equal(response.status, 403);
  assert.ok(!f.queries.some((q) => q.includes('UPDATE public."SchoolClass"')));
});
