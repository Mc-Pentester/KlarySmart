import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncPullHandler, createSyncSnapshotHandler } from "../src/sync/pull.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal: AuthPrincipal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};
const deviceId = "70000000-0000-4000-8000-000000000001";
const secret = "test-only-sync-cursor-secret-at-least-32-bytes";
const changeId = "80000000-0000-4000-8000-000000000001";

function fixture(rows: unknown[] = [], options: { allowed?: boolean; campusAllowed?: boolean; academicYearAllowed?: boolean; classAllowed?: boolean; subjectAllowed?: boolean; enrollmentAllowed?: boolean; attendanceAllowed?:boolean; assessmentAllowed?:boolean; gradeAllowed?:boolean; reportCardAllowed?:boolean; studentAllowed?:boolean; guardianAllowed?:boolean; deviceActive?: boolean; secret?: string; reportCardRows?: Array<Record<string, unknown>> } = {}) {
  const queries: string[] = [];
  const executions: string[] = [];
  const values: unknown[][] = [];
  const tx: TenantTransaction = {
    $queryRaw: async <T>(parts: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const sql = parts.join("?"); queries.push(sql); values.push(params);
      if (sql.includes("set_config")) return [] as T;
      if (sql.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
      if (sql.includes("SELECT EXISTS (") && sql.includes('permission."key"')) {
        const permission = params.find(value => typeof value === "string" && (value === "campus.read" || value === "academic_year.read" || value === "class.read" || value === "subject.read" || value === "enrollment.read" || value === "attendance.read" || value === "assessment.read" || value === "grade.read" || value === "report.academic.read" || value === "timetable.read" || value === "student.read" || value === "guardian.read"));
        return [{ allowed: permission === "academic_year.read" ? options.academicYearAllowed !== false : permission === "class.read" ? options.classAllowed !== false : permission === "subject.read" ? options.subjectAllowed !== false : permission === "enrollment.read" ? options.enrollmentAllowed !== false : permission === "attendance.read" ? options.attendanceAllowed !== false : permission === "assessment.read" ? options.assessmentAllowed !== false : permission === "grade.read" ? options.gradeAllowed !== false : permission === "report.academic.read" ? options.reportCardAllowed !== false : permission === "student.read" ? options.studentAllowed !== false : permission === "guardian.read" ? options.guardianAllowed !== false : options.campusAllowed !== false }] as T;
      }
      if (sql.includes('FROM public."MembershipRole"')) { const required = params.find(value => Array.isArray(value)) as unknown[] | undefined; return [{ grantedCount: options.allowed === false ? Math.max(0, (required?.length ?? 1) - 1) : required?.length ?? 1 }] as T; }
      if (sql.includes('FROM public."Device"')) return (options.deviceActive === false ? [] : [{ id: deviceId }]) as T;
      if (sql.includes("lock_sync_journal_state")) return [{ sequence: 2n }] as T;
      if (sql.includes('FROM public."ReportCard"')) {
        if (options.reportCardRows) {
          const afterDate=params[1] as string|null, afterId=params[4] as string|null, limit=params[5] as number;
          const ordered=[...options.reportCardRows].sort((a,b)=>String(b.issuedAt).localeCompare(String(a.issuedAt))||String(a.id).localeCompare(String(b.id)));
          const filtered=afterDate===null?ordered:ordered.filter(row=>String(row.issuedAt)<afterDate||(String(row.issuedAt)===afterDate&&String(row.id)>String(afterId)));
          return filtered.slice(0,limit) as T;
        }
        return [{ id: "63000000-0000-4000-8000-000000000001", enrollmentId: "61000000-0000-4000-8000-000000000001", academicYearId: "50000000-0000-4000-8000-000000000001", period: "T1", status: "ISSUED", snapshot: { student: { firstName: "Marie" } }, issuedAt: "2026-12-10T00:00:00.000Z", issuedAtCursor: "2026-12-10T00:00:00.000Z", voidedAt: null, voidReason: null, syncVersion: 1 }] as T;
      }
      if (sql.includes('FROM public."Assessment" a')) return [{ aggregate: {
        assessment: { id: "61000000-0000-4000-8000-000000000001", schoolClassId: "51000000-0000-4000-8000-000000000001",
          academicYearId: "50000000-0000-4000-8000-000000000001", subjectId: "52000000-0000-4000-8000-000000000001",
          title: "Contrôle", assessmentType: "TEST", period: "T1", heldOn: "2026-12-10", maxPoints: "20.00",
          coefficient: "1.00", status: "DRAFT", publishedAt: null, syncVersion: 2,
          createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" }, grades: [] } }] as T;

      if (sql.includes('FROM public."SyncChange"')) {
        const guardianCapability = params[12] === true;
        return rows.filter(row => !["guardian","student_guardian"].includes(String((row as {entityType?:unknown}).entityType)) || guardianCapability) as T;
      }
      if (sql.includes('FROM public."Student"')) return [{ id: "60000000-0000-4000-8000-000000000001", admissionNumber: "ST-01", firstName: "Marie", lastName: "Jean", dateOfBirth: null, campusId: null, status: "ACTIVE", syncVersion: 1 }] as T;
      if (sql.includes('FROM public."Campus"')) return [{ id: "20000000-0000-4000-8000-000000000001", name: "Campus Central", code: "CENTRAL", syncVersion: 1, createdAt: new Date("2026-12-08T00:00:00.000Z"), updatedAt: new Date("2026-12-08T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."AcademicYear"')) return [{ id: "50000000-0000-4000-8000-000000000001", name: "2026-2027", startsOn: new Date("2026-08-01T00:00:00.000Z"), endsOn: new Date("2027-06-30T00:00:00.000Z"), status: "ACTIVE", syncVersion: 2, createdAt: new Date("2026-07-01T00:00:00.000Z"), updatedAt: new Date("2026-08-01T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."SchoolClass"')) return [{ id: "51000000-0000-4000-8000-000000000001", academicYearId: "50000000-0000-4000-8000-000000000001", campusId: null, name: "6e A", code: "6A", educationStage: "SECONDARY", gradeLevel: "6", capacity: 30, syncVersion: 1, createdAt: new Date("2026-07-01T00:00:00.000Z"), updatedAt: new Date("2026-07-01T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."Subject"')) return [{ id: "52000000-0000-4000-8000-000000000001", code: "MATH", name: "Mathématiques", syncVersion: 1, createdAt: new Date("2026-07-01T00:00:00.000Z"), updatedAt: new Date("2026-07-01T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."ClassSubject"')) return [{ schoolClassId: "51000000-0000-4000-8000-000000000001", academicYearId: "50000000-0000-4000-8000-000000000001", subjectId: "52000000-0000-4000-8000-000000000001", syncVersion: 1, createdAt: new Date("2026-07-01T00:00:00.000Z"), updatedAt: new Date("2026-07-01T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."StudentEnrollment"')) return [{ id: "53000000-0000-4000-8000-000000000001", studentId: "60000000-0000-4000-8000-000000000001", academicYearId: "50000000-0000-4000-8000-000000000001", schoolClassId: "51000000-0000-4000-8000-000000000001", status: "ACTIVE", syncVersion: 1, enrolledAt: new Date("2026-08-01T00:00:00.000Z"), withdrawnAt: null, createdAt: new Date("2026-08-01T00:00:00.000Z"), updatedAt: new Date("2026-08-01T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."Guardian" guardian')) return [{ id:"50000000-0000-4000-8000-000000000001",syncVersion:2,updatedAt:new Date("2026-12-12T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."StudentGuardian" link')) return [{ studentId:"60000000-0000-4000-8000-000000000001",guardianId:"50000000-0000-4000-8000-000000000001",syncVersion:2,updatedAt:new Date("2026-12-12T00:00:00.000Z") }] as T;
      if (sql.includes('FROM public."AttendanceSheet" sheet')) return [] as T;
      throw new Error("Unexpected SQL: " + sql);
    },
    $executeRaw: async (parts: TemplateStringsArray, ...params: unknown[]): Promise<number> => {
      const sql = parts.join("?"); executions.push(sql); values.push(params);
      return 1;
    },
  };
  const database: TenantDatabase = { $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx) };
  const auth = { async authenticate() { return principal; } };
  return { handler: createSyncPullHandler(auth, database, options.secret ?? secret), snapshotHandler: createSyncSnapshotHandler(auth, database, options.secret ?? secret), queries, executions, values };
}

function request(body: unknown, origin = "https://school.example.test") {
  return new Request("https://school.example.test/api/school/sync/pull", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("pull returns only tenant-scoped student changes with a signed opaque cursor", async () => {
  const createdAt = new Date("2026-12-11T16:00:00.000Z");
  const f = fixture([
    { id: changeId, sequence: 1n, entityType: "student", entityId: "60000000-0000-4000-8000-000000000001", changeVersion: 1, metadata: { student: { firstName: "Marie" } }, createdAt },
    { id: "80000000-0000-4000-8000-000000000002", sequence: 2n, entityType: "student", entityId: "60000000-0000-4000-8000-000000000002", changeVersion: 1, metadata: { student: { firstName: "Jean" } }, createdAt: new Date("2026-12-11T16:00:01.000Z") },
  ]);
  const response = await f.handler(request({ deviceId, limit: 1 }));
  assert.equal(response.status, 200);
  const body = await response.json() as { changes: Array<{ id: string }>; nextCursor: string; hasMore: boolean };
  assert.equal(body.changes.length, 1); assert.equal(body.changes[0].id, changeId);
  assert.equal(body.hasMore, true); assert.match(body.nextCursor, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const query = f.queries.find((sql) => sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes('change."organizationId" = ?::uuid'));
  assert.ok(query?.includes('change."sequence" > ?::bigint'));
  assert.ok(query?.includes('ORDER BY change."sequence" ASC'));
  assert.ok(query?.includes("change.\"entityType\" = 'student'"));
  assert.ok(query?.includes("NOT IN ('student', 'campus', 'academic_year', 'school_class', 'subject', 'class_subject', 'student_enrollment', 'attendance_sheet', 'assessment', 'timetable_slot', 'report_card', 'guardian', 'student_guardian')"));
  assert.ok(query?.includes('MIN(unsupported."sequence")'),
    "the pull cursor must stop before the first completed event the client cannot apply");
  assert.ok(f.executions.some((sql) => sql.includes('UPDATE public."Device" SET "lastSeenAt"')));
});

test("pull rejects invalid cursors and unregistered devices", async () => {
  const f = fixture([]);
  const first = await f.handler(request({ deviceId }));
  const cursor = (await first.json() as { nextCursor: string }).nextCursor;
  assert.equal((await f.handler(request({ deviceId, cursor }))).status, 200);
  const [iv, encoded, tag] = cursor.split(".");
  const tampered = iv + "." + (encoded.startsWith("A") ? "B" : "A") + encoded.slice(1) + "." + tag;
  assert.equal((await f.handler(request({ deviceId, cursor: tampered }))).status, 400);
  const revoked = await fixture([], { deviceActive: false }).handler(request({ deviceId }));
  assert.equal(revoked.status, 403);
  assert.equal((await revoked.json() as { code: string }).code, "DEVICE_REVOKED");
  assert.equal((await f.handler(request({ deviceId }, "https://attacker.example"))).status, 403);
  assert.equal((await f.handler(request({ deviceId, limit: 101 }))).status, 400);
});

test("pull fails closed when the cursor signing secret is too short", async () => {
  assert.equal((await fixture([], { secret: "short" }).handler(request({ deviceId }))).status, 503);
});

test("pull requires sync.pull", async () => {
  const f = fixture([], { allowed: false });
  assert.equal((await f.handler(request({ deviceId }))).status, 403);
  assert.equal(f.queries.some((sql) => sql.includes('FROM public."SyncChange"')), false);
});

test("pull delivers a PII-free student tombstone with its version and deletion timestamp", async () => {
  const deletedAt = "2026-12-11T17:30:00.000Z";
  const tombstone = {
    tombstone: {
      id: "60000000-0000-4000-8000-000000000099",
      version: 3,
      deletedAt,
    },
  };
  const f = fixture([{
    id: "80000000-0000-4000-8000-000000000099",
    sequence: 3n,
    entityType: "student",
    entityId: tombstone.tombstone.id,
    changeVersion: 3,
    metadata: tombstone,
    createdAt: new Date("2026-12-11T17:30:01.000Z"),
  }]);
  const response = await f.handler(request({ deviceId }));
  assert.equal(response.status, 200);
  const body = await response.json() as {
    changes: Array<{ entityType: string; entityId: string; changeVersion: number; data: typeof tombstone }>;
  };
  assert.equal(body.changes.length, 1);
  const delivered = body.changes[0];
  assert.equal(delivered.entityType, "student");
  assert.equal(delivered.entityId, tombstone.tombstone.id);
  assert.equal(delivered.changeVersion, 3);
  assert.deepEqual(delivered.data, tombstone);
  assert.equal(JSON.stringify(delivered).includes("firstName"), false);
  assert.equal(JSON.stringify(delivered).includes("admissionNumber"), false);
  assert.equal(JSON.stringify(delivered).includes("lastName"), false);
});

test("initial snapshot locks the tenant journal and returns a resumable high-water cursor", async () => {
  const f = fixture();
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, attendanceSheets:true }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { students: Array<{ id: string }>; campuses: Array<{ id: string; code: string }>; academicYears: Array<{ id: string; name: string; status: string }>; classes:Array<{id:string}>; subjects:Array<{id:string}>; classSubjects:Array<{schoolClassId:string}>; enrollments:Array<{id:string;studentId:string;status:string}>; attendanceSheets:Array<{id:string}>; attendanceReadable:boolean; cursor: string; snapshotSequence: string; complete: boolean };
  assert.equal(body.students.length, 1);
  assert.equal(body.campuses.length, 1);
  assert.equal(body.campuses[0].code, "CENTRAL");
  assert.equal(body.academicYears.length, 1);
  assert.equal(body.academicYears[0].name, "2026-2027");
  assert.equal(body.academicYears[0].status, "ACTIVE");
  assert.equal(body.classes.length, 1);
  assert.equal(body.subjects.length, 1);
  assert.equal(body.classSubjects.length, 1);
  assert.equal(body.enrollments.length, 1);
  assert.equal(body.enrollments[0].status, "ACTIVE");
  assert.equal(body.attendanceSheets.length,0);
  assert.equal(body.attendanceReadable,true);
  assert.equal(body.snapshotSequence, "2");
  assert.equal(body.complete, true);
  assert.ok(body.cursor.length > 20);
  const lockIndex = f.queries.findIndex(sql => sql.includes("lock_sync_journal_state"));
  const studentIndex = f.queries.findIndex(sql => sql.includes('FROM public."Student"'));
  assert.ok(lockIndex >= 0 && studentIndex > lockIndex);
  assert.ok(f.queries[studentIndex].includes('"deletedAt" IS NULL'));
  assert.ok(f.queries.some(sql => sql.includes('FROM public."AcademicYear"') && sql.includes('"deletedAt" IS NULL')));
  assert.ok(f.queries.some(sql => sql.includes('FROM public."StudentEnrollment"') && sql.includes('"deletedAt" IS NULL')));
  assert.ok(f.executions.some((sql) => sql.includes('UPDATE public."Device" SET "lastSeenAt"')));
});

test("pull includes authorized attendance sheet changes only for capable readers", async () => {
  const sheetId="84000000-0000-4000-8000-000000000001";
  const sheet={id:sheetId,schoolClassId:"51000000-0000-4000-8000-000000000001",attendanceDate:"2026-12-10",syncVersion:1,
    createdAt:"2026-12-10T10:00:00.000Z",updatedAt:"2026-12-10T10:00:00.000Z",
    records:[{enrollmentId:"53000000-0000-4000-8000-000000000001",status:"PRESENT",reason:null}]};
  const f=fixture([{id:changeId,sequence:4n,entityType:"attendance_sheet",entityId:sheetId,changeVersion:1,
    metadata:{attendanceSheet:sheet},createdAt:new Date("2026-12-10T10:00:00.000Z")}],{attendanceAllowed:true});
  const response=await f.handler(request({deviceId,attendanceSheets:true}));
  assert.equal(response.status,200);
  const body=await response.json() as {changes:Array<{entityType:string;data:{attendanceSheet?:{id:string}}}>;attendanceReadable:boolean};
  assert.equal(body.attendanceReadable,true);
  assert.equal(body.changes[0]?.entityType,"attendance_sheet");
  assert.equal(body.changes[0]?.data.attendanceSheet?.id,sheetId);
});

test("pull includes authorized campus changes in journal order", async () => {
  const campusId = "20000000-0000-4000-8000-000000000001";
  const f = fixture([{ id: "80000000-0000-4000-8000-000000000011", sequence: 4n, entityType: "campus", entityId: campusId,
    changeVersion: 2, metadata: { campus: { id: campusId, name: "Campus Nord", code: "NORD", syncVersion: 2, createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-09T00:00:00.000Z" } }, createdAt: new Date("2026-12-09T00:00:00.000Z") }]);
  const response = await f.handler(request({ deviceId }));
  assert.equal(response.status, 200);
  const body = await response.json() as { changes: Array<{ entityType: string; data: { campus?: { name: string } } }> };
  assert.equal(body.changes.length, 1);
  assert.equal(body.changes[0].entityType, "campus");
  assert.equal(body.changes[0].data.campus?.name, "Campus Nord");
});

test("pull delivers school classes, subjects and class-subject links in journal order", async () => {
  const classId = "51000000-0000-4000-8000-000000000001";
  const subjectId = "52000000-0000-4000-8000-000000000001";
  const yearId = "50000000-0000-4000-8000-000000000001";
  const createdAt = new Date("2026-12-12T00:00:00.000Z");
  const rows = [
    { id:"80000000-0000-4000-8000-000000000031", sequence:7n, entityType:"school_class", entityId:classId, changeVersion:1, metadata:{schoolClass:{id:classId,academicYearId:yearId,campusId:null,name:"6e A",code:"6A",educationStage:"SECONDARY",gradeLevel:"6",capacity:30,syncVersion:1,createdAt:createdAt.toISOString(),updatedAt:createdAt.toISOString()}}, createdAt },
    { id:"80000000-0000-4000-8000-000000000032", sequence:8n, entityType:"subject", entityId:subjectId, changeVersion:1, metadata:{subject:{id:subjectId,code:"MATH",name:"Mathématiques",syncVersion:1,createdAt:createdAt.toISOString(),updatedAt:createdAt.toISOString()}}, createdAt },
    { id:"80000000-0000-4000-8000-000000000033", sequence:9n, entityType:"class_subject", entityId:[classId,yearId,subjectId].join(":"), changeVersion:1, metadata:{classSubject:{schoolClassId:classId,academicYearId:yearId,subjectId,syncVersion:1,createdAt:createdAt.toISOString(),updatedAt:createdAt.toISOString()}}, createdAt },
  ];
  const f = fixture(rows);
  const response = await f.handler(request({deviceId}));
  assert.equal(response.status,200);
  const body = await response.json() as {changes:Array<{entityType:string;entityId:string;data:Record<string,unknown>}>};
  assert.deepEqual(body.changes.map(change=>change.entityType),["school_class","subject","class_subject"]);
  assert.equal((body.changes[0].data.schoolClass as {id:string}).id,classId);
  assert.equal((body.changes[1].data.subject as {id:string}).id,subjectId);
  assert.equal((body.changes[2].data.classSubject as {subjectId:string}).subjectId,subjectId);
});
test("pull delivers authorized enrollment changes in journal order", async () => {
  const enrollmentId = "53000000-0000-4000-8000-000000000001";
  const enrollment = {
    id: enrollmentId,
    studentId: "60000000-0000-4000-8000-000000000001",
    academicYearId: "50000000-0000-4000-8000-000000000001",
    schoolClassId: "51000000-0000-4000-8000-000000000001",
    status: "WITHDRAWN",
    syncVersion: 2,
    enrolledAt: "2026-08-01T00:00:00.000Z",
    withdrawnAt: "2026-12-12T00:00:00.000Z",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
  };
  const f = fixture([{
    id: "80000000-0000-4000-8000-000000000041", sequence: 12n,
    entityType: "student_enrollment", entityId: enrollmentId, changeVersion: 2,
    metadata: { enrollment }, createdAt: new Date("2026-12-12T00:00:01.000Z"),
  }]);
  const response = await f.handler(request({ deviceId }));
  assert.equal(response.status, 200);
  const body = await response.json() as { changes: Array<{ entityType: string; entityId: string; changeVersion: number; data: { enrollment?: { status: string } } }> };
  assert.equal(body.changes.length, 1);
  assert.equal(body.changes[0].entityType, "student_enrollment");
  assert.equal(body.changes[0].entityId, enrollmentId);
  assert.equal(body.changes[0].changeVersion, 2);
  assert.equal(body.changes[0].data.enrollment?.status, "WITHDRAWN");
  const query = f.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes("change.\"entityType\" = 'student_enrollment'"));
});

test("enrollment changes remain cursor barriers without enrollment.read", async () => {
  const f = fixture([{
    id: "80000000-0000-4000-8000-000000000042", sequence: 13n,
    entityType: "student_enrollment", entityId: "53000000-0000-4000-8000-000000000001",
    changeVersion: 1, metadata: { enrollment: {} }, createdAt: new Date("2026-12-12T00:00:01.000Z"),
  }], { enrollmentAllowed: false });
  const response = await f.handler(request({ deviceId }));
  assert.equal(response.status, 200);
  const body = await response.json() as { changes: Array<{ entityType: string }>; enrollmentsReadable?: boolean };
  // The mocked query layer does not execute SQL predicates; assert the permission gate and cursor barrier directly.
  assert.equal(body.changes.length, 1);
  assert.equal(body.enrollmentsReadable, false);
  const queryIndex = f.queries.findIndex(sql => sql.includes('FROM public."SyncChange"'));
  const query = f.queries[queryIndex];
  assert.ok(query?.includes("NOT ?::boolean"));
  assert.ok(query?.includes("unsupported.\"entityType\" = 'student_enrollment'"));
  assert.ok(f.values[queryIndex].includes(false));
});

test("catalog events remain cursor barriers when their read permission is missing", async () => {
  const f = fixture([], { classAllowed:false });
  const response = await f.handler(request({deviceId}));
  assert.equal(response.status,200);
  const query = f.queries.find(sql=>sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes("NOT ?::boolean"));
  assert.ok(query?.includes("unsupported.\"entityType\" = 'school_class'"));
});
test("campus events remain a cursor barrier for members without campus.read", async () => {
  const f = fixture([], { campusAllowed: false });
  const response = await f.handler(request({ deviceId }));
  assert.equal(response.status, 200);
  const query = f.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes("NOT ?::boolean"));
});

 
test("catalog-only snapshot avoids replacing students, campuses, years and the shared cursor", async () => {
  const f = fixture();
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method:"POST",
    headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
    body:JSON.stringify({deviceId,catalogOnly:true}),
  }));
  assert.equal(response.status,200);
  const body = await response.json() as {students:unknown[];campuses:unknown[];academicYears:unknown[];classes:unknown[];subjects:unknown[];classSubjects:unknown[];catalogOnly:boolean};
  assert.deepEqual(body.students,[]);
  assert.deepEqual(body.campuses,[]);
  assert.deepEqual(body.academicYears,[]);
  assert.equal(body.classes.length,1);
  assert.equal(body.subjects.length,1);
  assert.equal(body.classSubjects.length,1);
  assert.equal(body.catalogOnly,true);
  assert.equal(f.queries.some(sql=>sql.includes('FROM public."Student"')),false);
  assert.equal(f.queries.some(sql=>sql.includes('FROM public."Campus"')),false);
  assert.equal(f.queries.some(sql=>sql.includes('FROM public."AcademicYear"')),false);
});
test("catalog snapshot reports incomplete when any catalog read permission is missing", async () => {
  const f = fixture([], { classAllowed: false });
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method:"POST",
    headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
    body:JSON.stringify({deviceId,catalogOnly:true}),
  }));
  assert.equal(response.status,200);
  const body = await response.json() as { catalogComplete:boolean; classes:unknown[]; subjects:unknown[]; classSubjects:unknown[] };
  assert.equal(body.catalogComplete,false);
  assert.deepEqual(body.classes,[]);
  assert.equal(body.subjects.length,1);
  assert.deepEqual(body.classSubjects,[]);
});
test("pull delivers authorized academic-year changes in journal order", async () => {
  const yearId = "50000000-0000-4000-8000-000000000001";
  const academicYear = { id: yearId, name: "2026-2027", startsOn: "2026-08-01T00:00:00.000Z",
    endsOn: "2027-06-30T00:00:00.000Z", status: "ACTIVE", syncVersion: 2,
    createdAt: "2026-07-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z" };
  const f = fixture([{ id: "80000000-0000-4000-8000-000000000021", sequence: 5n,
    entityType: "academic_year", entityId: yearId, changeVersion: 2,
    metadata: { academicYear }, createdAt: new Date("2026-08-01T00:00:00.000Z") }]);
  const response = await f.handler(request({ deviceId }));
  assert.equal(response.status, 200);
  const body = await response.json() as { changes: Array<{ entityType: string; entityId: string; changeVersion: number; data: { academicYear?: typeof academicYear } }> };
  assert.equal(body.changes.length, 1);
  assert.equal(body.changes[0].entityType, "academic_year");
  assert.equal(body.changes[0].entityId, yearId);
  assert.equal(body.changes[0].changeVersion, 2);
  assert.equal(body.changes[0].data.academicYear?.status, "ACTIVE");
  const query = f.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes("'academic_year'"));
  assert.ok(query?.includes("MIN(unsupported."));
});


test("academic-year-only snapshot avoids reading or replacing student and campus data", async () => {
  const f = fixture();
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, academicYearsOnly: true }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { students: unknown[]; campuses: unknown[]; academicYears: Array<{ name: string }>; complete: boolean };
  assert.deepEqual(body.students, []);
  assert.deepEqual(body.campuses, []);
  assert.equal(body.academicYears[0].name, "2026-2027");
  assert.equal(body.complete, true);
  assert.equal(f.queries.some(sql => sql.includes('FROM public."Student"')), false);
  assert.equal(f.queries.some(sql => sql.includes('FROM public."Campus"')), false);
  assert.ok(f.queries.some(sql => sql.includes('FROM public."AcademicYear"')));
});


test("enrollment-only snapshot returns enrollment rows without replacing other modules", async () => {
  const f = fixture();
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, enrollmentsOnly: true }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { students: unknown[]; campuses: unknown[]; academicYears: unknown[]; classes: unknown[]; subjects: unknown[]; classSubjects: unknown[]; enrollments: Array<{ id: string }>; enrollmentsComplete: boolean; enrollmentsOnly: boolean };
  assert.deepEqual(body.students, []);
  assert.deepEqual(body.campuses, []);
  assert.deepEqual(body.academicYears, []);
  assert.deepEqual(body.classes, []);
  assert.deepEqual(body.subjects, []);
  assert.deepEqual(body.classSubjects, []);
  assert.equal(body.enrollments.length, 1);
  assert.equal(body.enrollmentsComplete, true);
  assert.equal(body.enrollmentsOnly, true);
  assert.ok(f.queries.some(sql => sql.includes('FROM public."StudentEnrollment"')));
  assert.equal(f.queries.some(sql => sql.includes('FROM public."Student"')), false);
});

test("initial snapshot omits enrollments when enrollment.read is missing", async () => {
  const f = fixture([], { enrollmentAllowed: false });
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { enrollments: unknown[] };
  assert.deepEqual(body.enrollments, []);
  assert.equal(f.queries.some(sql => sql.includes('FROM public."StudentEnrollment"')), false);
});

test("academic-year-only snapshot requires academic_year.read", async () => {
  const f = fixture([], { academicYearAllowed: false });
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, academicYearsOnly: true }),
  }));
  assert.equal(response.status, 403);
  assert.equal(f.queries.some(sql => sql.includes("lock_sync_journal_state")), false);
});

test("assessment snapshot is isolated and requires both assessment and grade read permissions", async () => {
  const f = fixture([], { assessmentAllowed: true, gradeAllowed: true });
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, assessmentsOnly: true }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { assessments: Array<{ assessment: { id: string; syncVersion: number }; grades: unknown[] }>; assessmentsReadable: boolean; assessmentsOnly: boolean };
  assert.equal(body.assessmentsReadable, true);
  assert.equal(body.assessmentsOnly, true);
  assert.equal(body.assessments.length, 1);
  assert.equal(body.assessments[0].assessment.syncVersion, 2);
  assert.ok(f.queries.some(sql => sql.includes('FROM public."Assessment" a') && sql.includes('LEFT JOIN public."Grade"')));
  assert.equal((await fixture([], { assessmentAllowed: false }).snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, assessmentsOnly: true }),
  }))).status, 403);
});


test("report-card snapshot is isolated and requires report.academic.read", async () => {
  const f = fixture([], { reportCardAllowed: true });
  const response = await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, reportCardsOnly: true }),
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { reportCards: Array<{ reportCard: { id: string; syncVersion: number } }>; reportCardsReadable: boolean; reportCardsOnly: boolean; reportCardsHasMore:boolean; reportCardsNextCursor:string|null; reportCardsSnapshotCursor:string };
  assert.equal(body.reportCardsReadable, true);
  assert.equal(body.reportCardsOnly, true);
  assert.equal(body.reportCards.length, 1);
  assert.equal(body.reportCards[0].reportCard.syncVersion, 1);
  assert.equal(body.reportCardsHasMore,false);
  assert.equal(body.reportCardsNextCursor,null);
  assert.match(body.reportCardsSnapshotCursor,/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.ok(f.queries.some(sql => sql.includes('FROM public."ReportCard"')));
  const denied = fixture([], { reportCardAllowed: false });
  const deniedResponse = await denied.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, reportCardsOnly: true }),
  }));
  assert.equal(deniedResponse.status, 403);
  assert.equal(denied.queries.some(sql => sql.includes("lock_sync_journal_state")), false);
});


test("report-card snapshots paginate with an authenticated stable keyset cursor", async () => {
  const rows=Array.from({length:5001},(_,index)=>({
    id:"63000000-0000-4000-8000-"+String(index+1).padStart(12,"0"),
    enrollmentId:"61000000-0000-4000-8000-000000000001",
    academicYearId:"50000000-0000-4000-8000-000000000001",
    period:"T1",status:"ISSUED",snapshot:{student:{firstName:"Élève "+index}},
    issuedAt:new Date(Date.UTC(2026,11,23,0,0,index)).toISOString(),issuedAtCursor:new Date(Date.UTC(2026,11,23,0,0,index)).toISOString(),
    voidedAt:null,voidReason:null,syncVersion:1,
  }));
  const f=fixture([],{reportCardRows:rows});
  const makeRequest=(pageCursor?:string)=>new Request("https://school.example.test/api/school/sync/snapshot",{
    method:"POST",headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
    body:JSON.stringify({deviceId,reportCardsOnly:true,reportCardsPagination:true,...(pageCursor?{reportCardsPageCursor:pageCursor}:{})}),
  });
  const first=await f.snapshotHandler(makeRequest());
  assert.equal(first.status,200);
  const page1=await first.json() as {reportCards:Array<{reportCard:{id:string}}>;reportCardsHasMore:boolean;reportCardsNextCursor:string|null;reportCardsSnapshotCursor:string};
  assert.equal(page1.reportCards.length,200);
  assert.equal(page1.reportCardsHasMore,true);
  assert.ok(page1.reportCardsNextCursor);
  const second=await f.snapshotHandler(makeRequest(page1.reportCardsNextCursor!));
  assert.equal(second.status,200);
  const page2=await second.json() as {reportCards:Array<{reportCard:{id:string}}>;reportCardsHasMore:boolean;reportCardsNextCursor:string|null;reportCardsSnapshotCursor:string};
  assert.equal(page2.reportCards.length,200);
  assert.equal(page2.reportCardsHasMore,true);
  assert.equal(page2.reportCardsSnapshotCursor,page1.reportCardsSnapshotCursor);
  const all=[...page1.reportCards,...page2.reportCards];
  let nextCursor=page2.reportCardsNextCursor;
  while(nextCursor) {
    const response=await f.snapshotHandler(makeRequest(nextCursor));
    assert.equal(response.status,200);
    const page=await response.json() as {reportCards:Array<{reportCard:{id:string}}>;reportCardsHasMore:boolean;reportCardsNextCursor:string|null;reportCardsSnapshotCursor:string};
    assert.ok(page.reportCards.length<=200);
    assert.equal(page.reportCardsSnapshotCursor,page1.reportCardsSnapshotCursor);
    all.push(...page.reportCards);
    nextCursor=page.reportCardsNextCursor;
    assert.equal(page.reportCardsHasMore,!!nextCursor);
  }
  assert.equal(all.length,5001);
  assert.equal(new Set(all.map(row=>row.reportCard.id)).size,5001);
  assert.equal(f.queries.filter(sql=>sql.includes("lock_sync_journal_state")).length,1);
  const legacyFixture=fixture([],{reportCardRows:rows});
  const legacyResponse=await legacyFixture.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot",{
    method:"POST",headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
    body:JSON.stringify({deviceId,reportCardsOnly:true}),
  }));
  assert.equal(legacyResponse.status,413);
  const cursor=page1.reportCardsNextCursor!;
  const tampered=(cursor.startsWith("A")?"B":"A")+cursor.slice(1);
  assert.equal((await f.snapshotHandler(makeRequest(tampered))).status,400);
});

test("pull delivers report-card snapshots only to capable devices with report.academic.read", async () => {
  const id = "63000000-0000-4000-8000-000000000001";
  const metadata = { reportCard: { id, status: "ISSUED", syncVersion: 1, snapshot: { student: { firstName: "Marie" } } } };
  const f = fixture([{ id: "80000000-0000-4000-8000-000000000013", sequence: 3n, entityType: "report_card",
    entityId: id, changeVersion: 1, metadata, createdAt: new Date("2026-12-11T18:02:00.000Z") }], { reportCardAllowed: true });
  const response = await f.handler(request({ deviceId, reportCards: true }));
  assert.equal(response.status, 200);
  const body = await response.json() as { changes: Array<{ entityType: string; entityId: string; data: typeof metadata }>; reportCardsReadable: boolean };
  assert.equal(body.reportCardsReadable, true);
  assert.equal(body.changes[0]?.entityType, "report_card");
  assert.equal(body.changes[0]?.entityId, id);
  assert.deepEqual(body.changes[0]?.data, metadata);
  const query = f.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes("change.\"entityType\" = 'report_card'"));
  assert.ok(query?.includes("NOT ?::boolean AND unsupported.\"entityType\" = 'report_card'"));
  const denied = fixture([{ id: "80000000-0000-4000-8000-000000000014", sequence: 4n, entityType: "report_card",
    entityId: id, changeVersion: 1, metadata, createdAt: new Date("2026-12-11T18:03:00.000Z") }], { reportCardAllowed: false });
  const deniedResponse = await denied.handler(request({ deviceId, reportCards: true }));
  assert.equal(deniedResponse.status, 200);
  const deniedBody = await deniedResponse.json() as { reportCardsReadable: boolean };
  assert.equal(deniedBody.reportCardsReadable, false);
  const deniedQuery = denied.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(deniedQuery?.includes("NOT ?::boolean AND unsupported.\"entityType\" = 'report_card'"));
  assert.ok(denied.values[denied.queries.indexOf(deniedQuery!)].includes(false));
});


test("report-card access does not require student.read on pull or report-card-only snapshot", async () => {
  const id = "63000000-0000-4000-8000-000000000001";
  const metadata = { reportCard: { id, status: "ISSUED", syncVersion: 1, snapshot: { student: { firstName: "Marie" } } } };
  const pullFixture = fixture([{
    id: "80000000-0000-4000-8000-000000000031", sequence: 8n, entityType: "report_card",
    entityId: id, changeVersion: 1, metadata, createdAt: new Date("2026-12-11T18:04:00.000Z"),
  }], { reportCardAllowed: true, studentAllowed: false });
  const pullResponse = await pullFixture.handler(request({ deviceId, reportCards: true }));
  assert.equal(pullResponse.status, 200);
  const pullBody = await pullResponse.json() as { changes: Array<{ entityType: string }>; reportCardsReadable: boolean };
  assert.equal(pullBody.reportCardsReadable, true);
  assert.equal(pullBody.changes[0]?.entityType, "report_card");
  const pullQuery = pullFixture.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(pullQuery?.includes(`NOT ?::boolean AND unsupported."entityType" = 'student'`));
  assert.ok(pullQuery?.includes(`(?::boolean AND change."entityType" = 'student')`));

  const snapshotFixture = fixture([], { reportCardAllowed: true, studentAllowed: false });
  const snapshotResponse = await snapshotFixture.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId, reportCardsOnly: true }),
  }));
  assert.equal(snapshotResponse.status, 200);
  assert.ok(snapshotFixture.queries.some(sql => sql.includes('FROM public."ReportCard"')));
  assert.equal(snapshotFixture.queries.some(sql => sql.includes('FROM public."Student"')), false);

  const regularSnapshot = fixture([], { studentAllowed: false });
  const denied = await regularSnapshot.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method: "POST",
    headers: { Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", Origin: "https://school.example.test", "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
  }));
  assert.equal(denied.status, 403);
  assert.equal(regularSnapshot.queries.some(sql => sql.includes("lock_sync_journal_state")), false);
});

test("pull delivers assessment aggregates only to capable devices with both read permissions", async () => {
  const assessmentId="61000000-0000-4000-8000-000000000001";
  const metadata={assessment:{id:assessmentId,syncVersion:2,status:"DRAFT"},grades:[]};
  const f=fixture([{id:"80000000-0000-4000-8000-000000000011",sequence:2n,entityType:"assessment",
    entityId:assessmentId,changeVersion:2,metadata,createdAt:new Date("2026-12-11T18:00:00.000Z")}],
    {assessmentAllowed:true,gradeAllowed:true});
  const response=await f.handler(request({deviceId,assessmentGrades:true}));
  assert.equal(response.status,200);
  const body=await response.json() as {changes:Array<{entityType:string;entityId:string;data:typeof metadata}>;assessmentsReadable:boolean};
  assert.equal(body.assessmentsReadable,true);
  assert.equal(body.changes[0]?.entityType,"assessment");
  assert.equal(body.changes[0]?.entityId,assessmentId);
  assert.deepEqual(body.changes[0]?.data,metadata);
  const query=f.queries.find(sql=>sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes("change.\"entityType\" = 'assessment'"));
  assert.ok(query?.includes("NOT ?::boolean AND unsupported.\"entityType\" = 'assessment'"));
  const deniedPull=fixture([{id:"80000000-0000-4000-8000-000000000012",sequence:3n,entityType:"assessment",
    entityId:assessmentId,changeVersion:3,metadata,createdAt:new Date("2026-12-11T18:01:00.000Z")}],
    {assessmentAllowed:true,gradeAllowed:false});
  const deniedResponse=await deniedPull.handler(request({deviceId,assessmentGrades:true}));
  assert.equal(deniedResponse.status,200);
  const deniedBody=await deniedResponse.json() as {assessmentsReadable:boolean};
  assert.equal(deniedBody.assessmentsReadable,false);
  const deniedQuery=deniedPull.queries.find(sql=>sql.includes('FROM public."SyncChange"'));
  assert.ok(deniedQuery?.includes("NOT ?::boolean AND unsupported.\"entityType\" = 'assessment'"));
  assert.ok(deniedPull.values[deniedPull.queries.indexOf(deniedQuery!)].includes(false));

  const deniedSnapshot=fixture([], {assessmentAllowed:true,gradeAllowed:false});
  const snapshotResponse=await deniedSnapshot.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot", {
    method:"POST",
    headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
    body:JSON.stringify({deviceId,assessmentsOnly:true}),
  }));
  assert.equal(snapshotResponse.status,403);
});

test("guardian journal changes require guardian.read and student.read",async()=>{
 const guardianChange={id:"80000000-0000-4000-8000-000000000021",sequence:3n,entityType:"guardian",entityId:"50000000-0000-4000-8000-000000000001",changeVersion:1,metadata:{guardian:{id:"50000000-0000-4000-8000-000000000001",syncVersion:1}},createdAt:new Date("2026-12-11T16:00:00.000Z")};
 const allowed=fixture([guardianChange],{guardianAllowed:true,studentAllowed:true});
 const response=await allowed.handler(request({deviceId,guardians:true}));
 assert.equal(response.status,200);
 const body=await response.json() as {changes:Array<{entityType:string;data:unknown}>;guardiansReadable:boolean};
 assert.equal(body.guardiansReadable,true);
 assert.equal(body.changes[0]?.entityType,"guardian");
 assert.equal(JSON.stringify(body.changes[0]?.data).includes("phone"),false);
 const denied=fixture([guardianChange],{guardianAllowed:false,studentAllowed:true});
 const deniedResponse=await denied.handler(request({deviceId,guardians:true}));
 assert.equal(deniedResponse.status,200);
 const deniedBody=await deniedResponse.json() as {guardiansReadable:boolean};
 assert.equal(deniedBody.guardiansReadable,false);
 const query=denied.queries.find(sql=>sql.includes('FROM public."SyncChange"'));
 assert.ok(query?.includes("guardian_link"));
 assert.ok(query?.includes('guardian_link."guardianId"::text=change."entityId"'));
 const legacy=fixture([guardianChange],{guardianAllowed:true,studentAllowed:true});
 const legacyResponse=await legacy.handler(request({deviceId}));
 const legacyBody=await legacyResponse.json() as {guardiansReadable:boolean};
 assert.equal(legacyBody.guardiansReadable,false);
 const legacyQueryIndex=legacy.queries.findIndex(sql=>sql.includes('FROM public."SyncChange"'));
 assert.ok(legacyQueryIndex>=0);
 assert.equal(legacy.values[legacyQueryIndex][12],false,"legacy clients must not opt into guardian events");
 assert.ok(legacy.queries[legacyQueryIndex].includes("MIN(unsupported.\"sequence\")"));
 const noStudent=fixture([guardianChange],{guardianAllowed:true,studentAllowed:false});
 const noStudentResponse=await noStudent.handler(request({deviceId,guardians:true}));
 const noStudentBody=await noStudentResponse.json() as {guardiansReadable:boolean};
 assert.equal(noStudentBody.guardiansReadable,false);
});

test("guardian reference snapshot requires both permissions and returns only linked active-student references",async()=>{
 const f=fixture([], {guardianAllowed:true,studentAllowed:true});
 const response=await f.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot",{
  method:"POST",headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
  body:JSON.stringify({deviceId,guardiansOnly:true}),
 }));
 assert.equal(response.status,200);
 const body=await response.json() as {guardians:Array<{id:string;syncVersion:number}>;studentGuardians:Array<{studentId:string;guardianId:string}>;guardiansReadable:boolean;students:Array<unknown>};
 assert.equal(body.guardiansReadable,true);
 assert.equal(body.guardians.length,1);
 assert.equal(body.studentGuardians.length,1);
 assert.equal(body.students.length,0);
 assert.equal(JSON.stringify(body).includes("phone"),false);
 assert.equal(JSON.stringify(body).includes("hasCustody"),false);
 assert.ok(f.queries.some(sql=>sql.includes('FROM public."Guardian" guardian')&&sql.includes('student."deletedAt" IS NULL')));
 assert.ok(f.queries.some(sql=>sql.includes('FROM public."StudentGuardian" link')&&sql.includes('student."deletedAt" IS NULL')));
 const denied=fixture([], {guardianAllowed:false,studentAllowed:true});
 const deniedResponse=await denied.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot",{
  method:"POST",headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
  body:JSON.stringify({deviceId,guardiansOnly:true}),
 }));
 assert.equal(deniedResponse.status,403);
 const noStudents=fixture([], {guardianAllowed:true,studentAllowed:false});
 const noStudentResponse=await noStudents.snapshotHandler(new Request("https://school.example.test/api/school/sync/snapshot",{
  method:"POST",headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",Origin:"https://school.example.test","Content-Type":"application/json"},
  body:JSON.stringify({deviceId,guardiansOnly:true}),
 }));
 assert.equal(noStudentResponse.status,403);
});


test("guardian pull delivers relationship tombstones only to devices with guardian and student read permissions", async () => {
  const studentId = "20000000-0000-4000-8000-000000000001";
  const guardianId = "50000000-0000-4000-8000-000000000001";
  const entityId = studentId + ":" + guardianId;
  const tombstone = { id: entityId, version: 2, deletedAt: "2026-12-24T02:00:00.000Z" };
  const change = {
    id: "80000000-0000-4000-8000-000000000099", sequence: 9n, entityType: "student_guardian",
    entityId, changeVersion: 2,
    metadata: { studentGuardian: { studentId, guardianId, syncVersion: 2, deleted: true }, tombstone },
    createdAt: new Date("2026-12-24T02:00:00.000Z"),
  };
  const allowed = fixture([change], { guardianAllowed: true, studentAllowed: true });
  const response = await allowed.handler(request({ deviceId, guardians: true }));
  assert.equal(response.status, 200);
  const body = await response.json() as { changes: Array<{ entityType: string; data: { tombstone?: typeof tombstone } }> };
  assert.equal(body.changes[0]?.entityType, "student_guardian");
  assert.deepEqual(body.changes[0]?.data.tombstone, tombstone);
  const query = allowed.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(query?.includes("change.\"metadata\"->'studentGuardian'->>'deleted' = 'true'"));
  assert.ok(query?.includes("'guardian', 'student_guardian'"));

  const denied = fixture([change], { guardianAllowed: false, studentAllowed: true });
  const deniedResponse = await denied.handler(request({ deviceId, guardians: true }));
  assert.equal(deniedResponse.status, 200);
  const deniedQuery = denied.queries.find(sql => sql.includes('FROM public."SyncChange"'));
  assert.ok(deniedQuery?.includes("NOT ?::boolean AND unsupported.\"entityType\" IN ('guardian', 'student_guardian')"));
});
