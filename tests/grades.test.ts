import assert from "node:assert/strict";
import { test } from "node:test";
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
const yearId = "60000000-0000-4000-8000-000000000001";
const subjectId = "50000000-0000-4000-8000-000000000001";
const assessmentId = "b0000000-0000-4000-8000-000000000001";
const enrollmentA = "a0000000-0000-4000-8000-000000000001";
const enrollmentB = "a0000000-0000-4000-8000-000000000002";
const cookie = "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN";
const origin = "https://school.example.test";

type FixtureOptions = {
  permissionCount?: number;
  existingGrades?: number;
  assessmentStatus?: string;
  maxPoints?: number;
  roster?: string[];
  classExists?: boolean;
  subjectLinked?: boolean;
  publishCounts?: { students: number; grades: number };
};
function fixture(options: FixtureOptions = {}) {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const inserted: string[] = [];
  const opts = {
    permissionCount: 1,
    existingGrades: 0,
    assessmentStatus: "DRAFT",
    maxPoints: 20,
    roster: [enrollmentA, enrollmentB],
    classExists: true,
    subjectLinked: true,
    publishCounts: { students: 2, grades: 2 },
    ...options,
  };
  const tx: TenantTransaction = {
    $queryRaw: async <T>(strings: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const query = strings.join("?");
      queries.push(query);
      values.push(params);
      if (query.includes("set_config")) return [] as T;
      if (query.includes("COUNT(*)::int AS \"count\"") && query.includes("FROM public.\"Grade\"")) return [{ count: opts.existingGrades }] as T;
      if (query.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
      if (query.includes('FROM public."MembershipRole"')) return [{ grantedCount: opts.permissionCount }] as T;
      if (query.includes('FROM public."SchoolClass"')) return (opts.classExists ? [{ id: classId }] : []) as T;
      if (query.includes('FROM public."ClassSubject"') && query.includes('"subjectId"')) return (opts.subjectLinked ? [{ id: subjectId }] : []) as T;
      if (query.includes('FROM public."Subject"')) return [{ id: subjectId }] as T;
      if (query.includes('FROM public."Assessment"') && query.includes("FOR UPDATE")) {
        return [{ classId, yearId, maxPoints: opts.maxPoints, status: opts.assessmentStatus, syncVersion: 1 }] as T;
      }
      if (query.includes('FROM public."Assessment"') && query.includes('SELECT "id","schoolClassId"')) {
        return [{ id: assessmentId, schoolClassId: classId, academicYearId: yearId, subjectId,
          title: "Composition", assessmentType: "EXAM", period: "T1", heldOn: "2026-12-10",
          maxPoints: "20.00", coefficient: "1.00", status: "DRAFT", publishedAt: null,
          syncVersion: inserted.includes("assessment") ? 1 : 2, createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" }] as T;
      }
      if (query.includes('FROM public."Grade"') && query.includes('ORDER BY "enrollmentId"')) {
        return opts.roster.map((enrollmentId, index) => ({ id: "c0000000-0000-4000-8000-00000000000" + (index + 1),
          enrollmentId, points: "15.00", comment: "Évaluation de contrôle", syncVersion: 2,
          updatedAt: "2026-12-10T00:00:00.000Z" })) as T;
      }
      if (query.includes('FROM public."StudentEnrollment"') && query.includes("FOR SHARE")) {
        return opts.roster.map((id) => ({ id })) as T;
      }
      if (query.includes("AS students") && query.includes("AS grades")) return [opts.publishCounts] as T;
      if (query.includes('INSERT INTO public."Grade"')) { inserted.push("grade"); return [{ id: "c0000000-0000-4000-8000-000000000001" }] as T; }
      if (query.includes('INSERT INTO public."AuditEvent"')) { inserted.push("audit"); return [] as T; }
      if (query.includes('UPDATE public."Assessment"')) { inserted.push("publish"); return [{ id: assessmentId, status: "PUBLISHED" }] as T; }
      if (query.includes('INSERT INTO public."Subject"')) { inserted.push("subject"); return [{ id: subjectId, code: "MAT", name: "Mathématiques", syncVersion:1, createdAt:"2026-12-20T00:00:00.000Z", updatedAt:"2026-12-20T00:00:00.000Z" }] as T; }
      if (query.includes('INSERT INTO public."ClassSubject"')) return [{organizationId:principal.organizationId,schoolClassId:classId,academicYearId:yearId,subjectId,syncVersion:1,createdAt:"2026-12-20T00:00:00.000Z",updatedAt:"2026-12-20T00:00:00.000Z"}] as T;
      if (query.includes('INSERT INTO public."Assessment"')) { inserted.push("assessment"); return [{ id: assessmentId, syncVersion: 1 }] as T; }
      return [] as T;
    },
    $executeRaw: async (strings:TemplateStringsArray,...params:unknown[]) => { queries.push(strings.join("?")); values.push(params); return 1; },
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx),
  };
  const handlers = createGradeRouteHandlers({ authenticate: async () => principal }, database);
  return { handlers, queries, values, inserted };
}
function request(method: string, path: string, body?: unknown, requestOrigin = origin) {
  return new Request(origin + path, {
    method,
    headers: { Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: requestOrigin }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function gradePayload(ids: string[] = [enrollmentA, enrollmentB], points = 15) {
  return { grades: ids.map((enrollmentId) => ({ enrollmentId, points, comment: "Évaluation de contrôle" })) };
}
const gradePath = "/api/school/assessments/" + assessmentId + "/grades";

test("grade writes are tenant-scoped and audit the saved roster", async () => {
  const f = fixture({ permissionCount: 2 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, gradePayload()));
  assert.equal(response.status, 200);
  assert.equal(f.inserted.filter((x) => x === "grade").length, 2);
  assert.ok(f.inserted.includes("audit"));
  assert.ok(f.queries.some((query) => query.includes('INSERT INTO public."SyncChange"')));
  assert.ok(f.queries.some((query) => query.includes('INSERT INTO public."SyncOperation"')));
  assert.ok(f.queries.some((query) => query.includes('"syncVersion"')));
  const gradeQuery = f.queries.findIndex((q) => q.includes('INSERT INTO public."Grade"'));
  assert.ok(f.values[gradeQuery].includes(principal.organizationId));
});

test("grade entry rejects a score above the assessment maximum", async () => {
  const f = fixture({ permissionCount: 2, maxPoints: 10 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, gradePayload([enrollmentA, enrollmentB], 11)));
  assert.equal(response.status, 400);
  assert.equal(f.inserted.includes("grade"), false);
});

test("grade entry rejects an incomplete or foreign class roster", async () => {
  const f = fixture({ permissionCount: 2 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, gradePayload([enrollmentA])));
  assert.equal(response.status, 400);
  assert.equal(f.inserted.includes("grade"), false);
});

test("grade entry rejects duplicate enrollment identifiers", async () => {
  const f = fixture({ permissionCount: 2 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, { grades: [
    { enrollmentId: enrollmentA, points: 12 }, { enrollmentId: enrollmentA, points: 14 },
  ] }));
  assert.equal(response.status, 400);
  assert.equal(f.inserted.includes("grade"), false);
});

test("published assessments reject further grade changes", async () => {
  const f = fixture({ permissionCount: 2, assessmentStatus: "PUBLISHED" });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, gradePayload()));
  assert.equal(response.status, 409);
  assert.equal(f.inserted.includes("grade"), false);
});

test("publication requires one grade for every active enrollment", async () => {
  const f = fixture({ publishCounts: { students: 2, grades: 1 } });
  const response = await f.handlers.publish(request("POST", "/api/school/assessments/" + assessmentId + "/publish", {}));
  assert.equal(response.status, 409);
  assert.equal(f.inserted.includes("publish"), false);
});

test("publication writes publication metadata and an audit event", async () => {
  const f = fixture();
  const response = await f.handlers.publish(request("POST", "/api/school/assessments/" + assessmentId + "/publish", {}));
  assert.equal(response.status, 200);
  assert.ok(f.inserted.includes("publish"));
  assert.ok(f.inserted.includes("audit"));
  assert.ok(f.queries.some((query) => query.includes('INSERT INTO public."SyncChange"')));
});

test("published assessments cannot be published twice", async () => {
  const f = fixture({ assessmentStatus: "PUBLISHED" });
  const response = await f.handlers.publish(request("POST", "/api/school/assessments/" + assessmentId + "/publish", {}));
  assert.equal(response.status, 409);
  assert.equal(f.inserted.includes("publish"), false);
});

test("assessment creation rejects a class/year mismatch before inserting", async () => {
  const f = fixture({ classExists: false });
  const response = await f.handlers.assessmentCreate(request("POST", "/api/school/assessments", {
    academicYearId: yearId, assessmentType: "EXAM", classId, coefficient: 1, heldOn: "2026-12-10",
    maxPoints: 20, period: "T1", subjectId, title: "Composition",
  }));
  assert.equal(response.status, 404);
  assert.equal(f.inserted.includes("assessment"), false);
});

test("assessment creation requires the subject to be assigned to the class and year", async () => {
  const f = fixture({ subjectLinked: false });
  const response = await f.handlers.assessmentCreate(request("POST", "/api/school/assessments", {
    academicYearId: yearId, assessmentType: "EXAM", classId, coefficient: 1, heldOn: "2026-12-10",
    maxPoints: 20, period: "T1", subjectId, title: "Composition",
  }));
  assert.equal(response.status, 409);
  assert.equal(f.inserted.includes("assessment"), false);
});

test("published averages use assessment coefficients and stay within the selected class, year and period", async () => {
  const f = fixture();
  const response = await f.handlers.averagesList(request("GET", "/api/school/grade-averages?classId=" + classId + "&academicYearId=" + yearId + "&period=T1"));
  assert.equal(response.status, 200);
  const sql = f.queries.join("\\n");
  assert.ok(sql.includes('a."status"=\'PUBLISHED\''));
  assert.ok(sql.includes('SUM((g."points"/a."maxPoints")*20*a."coefficient")/NULLIF(SUM(a."coefficient"),0)'));
  assert.ok(sql.includes('a."schoolClassId"='));
  assert.ok(sql.includes('a."academicYearId"='));
  assert.ok(f.values.some((params) => params.includes(principal.organizationId)));
});

test("subject creation journals a versioned catalog event atomically", async () => {
  const f = fixture();
  const response = await f.handlers.subjectCreate(request("POST","/api/school/subjects",{code:"MAT",name:"Mathématiques"}));
  assert.equal(response.status,201);
  assert.ok(f.queries.some(query=>query.includes('INSERT INTO public."SyncOperation"')));
  assert.ok(f.queries.some(query=>query.includes('INSERT INTO public."SyncChange"')));
});
test("class-subject assignment journals its composite identity", async () => {
  const f = fixture();
  const response = await f.handlers.classSubjectAssign(request("POST","/api/school/class-subjects",{classId,academicYearId:yearId,subjectId}));
  assert.equal(response.status,201);
  const journal = f.queries.findIndex(query=>query.includes('INSERT INTO public."SyncChange"'));
  assert.ok(journal>=0);
  assert.ok(f.values[journal].includes([classId,yearId,subjectId].join(":")));
});
test("subject creation rejects foreign-origin requests", async () => {
  const f = fixture();
  const response = await f.handlers.subjectCreate(request("POST", "/api/school/subjects", { code: "MAT", name: "Mathématiques" }, "https://attacker.example"));
  assert.equal(response.status, 403);
  assert.equal(f.inserted.includes("subject"), false);
});

test("complete grade saves require both grade.create and grade.update", async () => {
  const f = fixture({ existingGrades: 1, permissionCount: 2 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, gradePayload()));
  assert.equal(response.status, 200);
  assert.ok(f.queries.some((q) => q.includes('permission."key" = ANY')));
});

test("grade endpoints fail closed when the membership lacks permission", async () => {
  const f = fixture({ permissionCount: 0 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, gradePayload()));
  assert.equal(response.status, 403);
  assert.equal(f.inserted.includes("grade"), false);
});

test("complete grade saves are denied when either create or update permission is missing", async () => {
  const f = fixture({ existingGrades: 1, permissionCount: 1 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, gradePayload()));
  assert.equal(response.status, 403);
  assert.equal(f.inserted.includes("grade"), false);
});

test("grade entry rejects malformed and non-numeric values", async () => {
  const f = fixture({ permissionCount: 2 });
  const response = await f.handlers.gradesSave(request("PUT", gradePath, { grades: [
    { enrollmentId: enrollmentA, points: "15" }, { enrollmentId: enrollmentB, points: 12 },
  ] }));
  assert.equal(response.status, 400);
  assert.equal(f.inserted.includes("grade"), false);
});
