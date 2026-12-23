import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { processSyncInboxBatch } from "../src/sync/worker.js";
import { studentIdentificationCode } from "../src/sync/student-code.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const enabled = process.env.SYNC_POSTGRES_INTEGRATION === "1";
const databaseUrl = process.env.DATABASE_URL;

test("real PostgreSQL worker applies create/update/delete atomically under runtime RLS", { skip: !enabled }, async () => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the PostgreSQL sync worker integration test.");
  const admin = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const organizationId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const deviceId = randomUUID();
  const secondDeviceId = randomUUID();
  const roleId = randomUUID();
  const studentId = randomUUID();
  const rollbackStudentId = randomUUID();
  const academicYearId = randomUUID();
  const schoolClassId = randomUUID();
  const enrollmentId = randomUUID();
  const attendanceSheetId = randomUUID();
  const subjectId = randomUUID();
  const assessmentId = randomUUID();
  const studentPayload = { studentCode: studentIdentificationCode(studentId), firstName: "Marie", lastName: "Jean", dateOfBirth: null, campusId: null };
  const enqueue = async (operationKind: "CREATE" | "UPDATE" | "DELETE", baseVersion: number, sequence: number, payload: Record<string, unknown>, idempotencyKey = randomUUID(), aggregateId = studentId) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    await admin.$executeRaw`
      INSERT INTO public."SyncInboxOperation"
        ("id","organizationId","deviceId","idempotencyKey","aggregateType","aggregateId","sequence","baseVersion","operationKind","payloadHash","payload","status")
      VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${deviceId}::uuid,${idempotencyKey},
        'student',${aggregateId}::uuid,${sequence},${baseVersion},${operationKind},${payloadHash},${JSON.stringify(payload)}::jsonb,'PENDING'::"SyncOperationStatus")
    `;
    return idempotencyKey;
  };
  const enqueueAttendance = async (operationKind:"CREATE"|"UPDATE",baseVersion:number,sequence:number,payload:Record<string,unknown>) => {
    const idempotencyKey=randomUUID();
    const payloadHash=createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    await admin.$executeRaw`
      INSERT INTO public."SyncInboxOperation"
        ("id","organizationId","deviceId","idempotencyKey","aggregateType","aggregateId","sequence","baseVersion","operationKind","payloadHash","payload","status")
      VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${deviceId}::uuid,${idempotencyKey},
        'attendance_sheet',${attendanceSheetId}::uuid,${sequence},${baseVersion},${operationKind},${payloadHash},
        ${JSON.stringify(payload)}::jsonb,'PENDING'::"SyncOperationStatus")
    `;
    return idempotencyKey;
  };
  const enqueueAssessment = async (baseVersion:number,sequence:number,payload:Record<string,unknown>,idempotencyKey=randomUUID(),sourceDeviceId=deviceId) => {
    const payloadHash=createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    await admin.$executeRaw`
      INSERT INTO public."SyncInboxOperation"
        ("id","organizationId","deviceId","idempotencyKey","aggregateType","aggregateId","sequence","baseVersion","operationKind","payloadHash","payload","status")
      VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${sourceDeviceId}::uuid,${idempotencyKey},
        'assessment',${assessmentId}::uuid,${sequence},${baseVersion},'UPDATE',${payloadHash},
        ${JSON.stringify(payload)}::jsonb,'PENDING'::"SyncOperationStatus")
    `;
    return idempotencyKey;
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>, options?: { maxWait?: number; timeout?: number; isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" }) => admin.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE klarysmart_runtime");
      return callback(transaction as unknown as TenantTransaction);
    }, options) as Promise<T>,
  };
  try {
    await admin.$executeRaw`INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES (${organizationId}::uuid,'Sync Worker Integration',${"sync-worker-"+organizationId},now())`;
    await admin.$executeRaw`INSERT INTO public."User" ("id","email","displayName") VALUES (${userId}::uuid,${"sync-worker-"+organizationId+"@example.invalid"},'Sync Worker Integration')`;
    await admin.$executeRaw`INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES (${membershipId}::uuid,${organizationId}::uuid,${userId}::uuid,'ACTIVE')`;
    await admin.$executeRaw`INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform") VALUES (${deviceId}::uuid,${organizationId}::uuid,${membershipId}::uuid,${"sync-worker-"+deviceId},'WEB')`;
    await admin.$executeRaw`INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform") VALUES (${secondDeviceId}::uuid,${organizationId}::uuid,${membershipId}::uuid,${"sync-worker-"+secondDeviceId},'WEB')`;
    await admin.$executeRaw`INSERT INTO public."Role" ("id","organizationId","scopeOrganizationId","key","name") VALUES (${roleId}::uuid,${organizationId}::uuid,${organizationId}::uuid,'sync-worker-test','Sync Worker Test')`;
    const permissions = await admin.$queryRaw<Array<{ id: string; key: string }>>`SELECT "id","key" FROM public."Permission" WHERE "key" IN ('student.create','student.update','student.archive','attendance.create','attendance.update','grade.create','grade.update')`;
    assert.equal(permissions.length, 7, "student, attendance and grade permissions must be seeded");
    for (const permission of permissions) await admin.$executeRaw`INSERT INTO public."RolePermission" ("roleId","permissionId") VALUES (${roleId}::uuid,${permission.id}::uuid)`;
    await admin.$executeRaw`INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId","roleScopeOrganizationId") VALUES (${organizationId}::uuid,${membershipId}::uuid,${roleId}::uuid,${organizationId}::uuid)`;

    await admin.$executeRaw`INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName","syncVersion") VALUES (${rollbackStudentId}::uuid,${organizationId}::uuid,${studentIdentificationCode(rollbackStudentId)},'RollbackOriginal','Student',1)`;
    await enqueue("CREATE", 0, 1, studentPayload);
    assert.deepEqual(await processSyncInboxBatch(database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
    let student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.firstName, "Marie");
    assert.equal(student[0]?.syncVersion, 1);

    await enqueue("UPDATE", 1, 2, { ...studentPayload, firstName: "Marie-Claire" });
    assert.deepEqual(await processSyncInboxBatch(database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
    student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.firstName, "Marie-Claire");
    assert.equal(student[0]?.syncVersion, 2);

    const rollbackKey = await enqueue("UPDATE", 1, 2, { admissionNumber: "LEGACY-ROLLBACK-001", firstName: "Must Roll Back", lastName: "Student", dateOfBirth: null, campusId: null }, randomUUID(), rollbackStudentId);
    await admin.$executeRaw`INSERT INTO public."SyncOperation" ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","completedAt") VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${deviceId}::uuid,${rollbackKey},${"a".repeat(64)},'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now())`;
    await assert.rejects(() => processSyncInboxBatch(database, organizationId, 1));
    student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.firstName, "Marie-Claire");
    assert.equal(student[0]?.syncVersion, 2);
    const rollbackStudent = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number }>>`SELECT "firstName","syncVersion" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${rollbackStudentId}::uuid`;
    assert.equal(rollbackStudent[0]?.firstName, "RollbackOriginal", "domain mutation must roll back when journal insertion fails");
    assert.equal(rollbackStudent[0]?.syncVersion, 1);
    await admin.$executeRaw`UPDATE public."SyncInboxOperation" SET "status"='FAILED'::"SyncOperationStatus" WHERE "organizationId"=${organizationId}::uuid AND "idempotencyKey"=${rollbackKey}`;

    await admin.$executeRaw`
      INSERT INTO public."AcademicYear" ("id","organizationId","name","startsOn","endsOn","status","updatedAt")
      VALUES (${academicYearId}::uuid,${organizationId}::uuid,'2026-2027','2026-08-01','2027-06-30','ACTIVE',now())
    `;
    await admin.$executeRaw`
      INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","name","code","educationStage","gradeLevel","capacity","updatedAt")
      VALUES (${schoolClassId}::uuid,${organizationId}::uuid,${academicYearId}::uuid,'6e A','6A','SECONDARY','6',40,now())
    `;
    await admin.$executeRaw`
      INSERT INTO public."StudentEnrollment" ("id","organizationId","studentId","academicYearId","schoolClassId","status")
      VALUES (${enrollmentId}::uuid,${organizationId}::uuid,${studentId}::uuid,${academicYearId}::uuid,${schoolClassId}::uuid,'ACTIVE')
    `;
    await admin.$executeRaw`
      INSERT INTO public."Subject" ("id","organizationId","code","name","updatedAt")
      VALUES (${subjectId}::uuid,${organizationId}::uuid,'MATH','Mathématiques',now())
    `;
    await admin.$executeRaw`
      INSERT INTO public."ClassSubject" ("organizationId","schoolClassId","academicYearId","subjectId","syncVersion","updatedAt")
      VALUES (${organizationId}::uuid,${schoolClassId}::uuid,${academicYearId}::uuid,${subjectId}::uuid,1,now())
    `;
    await admin.$executeRaw`
      INSERT INTO public."Assessment"
        ("id","organizationId","schoolClassId","academicYearId","subjectId","title","assessmentType","period","heldOn","maxPoints","coefficient","status","createdByUserId","syncVersion","createdAt","updatedAt")
      VALUES (${assessmentId}::uuid,${organizationId}::uuid,${schoolClassId}::uuid,${academicYearId}::uuid,
        ${subjectId}::uuid,'Contrôle','TEST','T1','2026-12-10',20,1,'DRAFT'::"AssessmentStatus",
        ${userId}::uuid,1,now(),now())
    `;
    const gradePayload={grades:[{enrollmentId,points:17.5,comment:"Bien"}]};
    await enqueueAssessment(1,2,gradePayload);
    assert.deepEqual(await processSyncInboxBatch(database,organizationId,1),{processed:1,applied:1,failed:0});
    let assessment=await admin.$queryRaw<Array<{syncVersion:number;status:string}>>`
      SELECT "syncVersion","status"::text AS "status" FROM public."Assessment"
      WHERE "organizationId"=${organizationId}::uuid AND "id"=${assessmentId}::uuid
    `;
    assert.equal(assessment[0]?.syncVersion,2);
    const firstGrade=await admin.$queryRaw<Array<{points:string;syncVersion:number;comment:string|null}>>`
      SELECT "points"::text AS "points","syncVersion","comment" FROM public."Grade"
      WHERE "organizationId"=${organizationId}::uuid AND "assessmentId"=${assessmentId}::uuid
    `;
    assert.equal(firstGrade[0]?.points,"17.50");
    assert.equal(firstGrade[0]?.syncVersion,2);
    assert.equal(firstGrade[0]?.comment,"Bien");

    await enqueueAssessment(2,3,{grades:[{enrollmentId,points:19,comment:"Très bien"}]});
    assert.deepEqual(await processSyncInboxBatch(database,organizationId,1),{processed:1,applied:1,failed:0});
    assessment=await admin.$queryRaw<Array<{syncVersion:number;status:string}>>`
      SELECT "syncVersion","status"::text AS "status" FROM public."Assessment"
      WHERE "organizationId"=${organizationId}::uuid AND "id"=${assessmentId}::uuid
    `;
    assert.equal(assessment[0]?.syncVersion,3);
    const updatedGrade=await admin.$queryRaw<Array<{points:string;syncVersion:number}>>`
      SELECT "points"::text AS "points","syncVersion" FROM public."Grade"
      WHERE "organizationId"=${organizationId}::uuid AND "assessmentId"=${assessmentId}::uuid
    `;
    assert.equal(updatedGrade[0]?.points,"19.00");
    assert.equal(updatedGrade[0]?.syncVersion,3);

    // Both devices have read version 3. The first write wins; the stale second
    // write must be rejected without overwriting the committed grade.
    await enqueueAssessment(3,4,{grades:[{enrollmentId,points:16,comment:"Appareil un"}]},randomUUID(),deviceId);
    assert.deepEqual(await processSyncInboxBatch(database,organizationId,1),{processed:1,applied:1,failed:0});
    const staleDeviceKey=await enqueueAssessment(3,5,{grades:[{enrollmentId,points:14,comment:"Appareil deux"}]},randomUUID(),secondDeviceId);
    assert.deepEqual(await processSyncInboxBatch(database,organizationId,1),{processed:1,applied:0,failed:1});
    const winningGrade=await admin.$queryRaw<Array<{points:string;syncVersion:number}>>`
      SELECT "points"::text AS "points","syncVersion" FROM public."Grade"
      WHERE "organizationId"=${organizationId}::uuid AND "assessmentId"=${assessmentId}::uuid
    `;
    assert.equal(winningGrade[0]?.points,"16.00");
    assert.equal(winningGrade[0]?.syncVersion,4);
    const staleOperation=await admin.$queryRaw<Array<{status:string}>>`
      SELECT "status"::text AS "status" FROM public."SyncInboxOperation"
      WHERE "organizationId"=${organizationId}::uuid AND "idempotencyKey"=${staleDeviceKey}
    `;
    assert.equal(staleOperation[0]?.status,"FAILED");
    assert.deepEqual(await processSyncInboxBatch(database,organizationId,1),{processed:0,applied:0,failed:0});
    const assessmentChanges=await admin.$queryRaw<Array<{metadata:unknown;changeVersion:number}>>`
      SELECT "metadata","changeVersion" FROM public."SyncChange"
      WHERE "organizationId"=${organizationId}::uuid AND "entityType"='assessment'
      ORDER BY "sequence"
    `;
    assert.equal(assessmentChanges.length,3);
    assert.deepEqual(assessmentChanges.map(row=>row.changeVersion),[2,3,4]);
    const metadata=assessmentChanges[0]?.metadata as {assessment?:Record<string,unknown>;grades?:Array<Record<string,unknown>>};
    assert.equal(metadata.assessment?.id,assessmentId);
    assert.equal(metadata.grades?.[0]?.enrollmentId,enrollmentId);
    assert.equal("firstName" in (metadata.grades?.[0]??{}),false);
    assert.equal("studentCode" in (metadata.grades?.[0]??{}),false);

    const attendancePayload={classId:schoolClassId,attendanceDate:"2026-12-10",
      records:[{enrollmentId,status:"PRESENT",reason:null}]};
    await enqueueAttendance("CREATE",0,1,attendancePayload);
    assert.deepEqual(await processSyncInboxBatch(database,organizationId,1),{processed:1,applied:1,failed:0});
    let attendance=await admin.$queryRaw<Array<{syncVersion:number}>>`
      SELECT "syncVersion" FROM public."AttendanceSheet" WHERE "organizationId"=${organizationId}::uuid AND "id"=${attendanceSheetId}::uuid
    `;
    assert.equal(attendance[0]?.syncVersion,1);
    let attendanceRecord=await admin.$queryRaw<Array<{status:string;reason:string|null}>>`
      SELECT "status"::text AS "status","reason" FROM public."AttendanceRecord"
      WHERE "organizationId"=${organizationId}::uuid AND "sheetId"=${attendanceSheetId}::uuid
    `;
    assert.equal(attendanceRecord[0]?.status,"PRESENT");
    await enqueueAttendance("UPDATE",1,2,{...attendancePayload,records:[{enrollmentId,status:"ABSENT",reason:"Maladie"}]});
    assert.deepEqual(await processSyncInboxBatch(database,organizationId,1),{processed:1,applied:1,failed:0});
    attendance=await admin.$queryRaw<Array<{syncVersion:number}>>`
      SELECT "syncVersion" FROM public."AttendanceSheet" WHERE "organizationId"=${organizationId}::uuid AND "id"=${attendanceSheetId}::uuid
    `;
    assert.equal(attendance[0]?.syncVersion,2);
    attendanceRecord=await admin.$queryRaw<Array<{status:string;reason:string|null}>>`
      SELECT "status"::text AS "status","reason" FROM public."AttendanceRecord"
      WHERE "organizationId"=${organizationId}::uuid AND "sheetId"=${attendanceSheetId}::uuid
    `;
    assert.equal(attendanceRecord[0]?.status,"ABSENT");
    assert.equal(attendanceRecord[0]?.reason,"Maladie");

    await enqueue("DELETE", 2, 3, {});
    assert.deepEqual(await processSyncInboxBatch(database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
    student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.syncVersion, 3);
    assert.ok(student[0]?.deletedAt);
    const changes = await admin.$queryRaw<Array<{ sequence: bigint; metadata: unknown }>>`SELECT "sequence","metadata" FROM public."SyncChange" WHERE "organizationId"=${organizationId}::uuid ORDER BY "sequence"`;
    assert.deepEqual(changes.map(change => String(change.sequence)), ["1", "2", "3", "4", "5", "6", "7", "8"]);
    assert.equal((changes[5]?.metadata as { attendanceSheet?: { syncVersion:number } }).attendanceSheet?.syncVersion,1);
    assert.equal((changes[6]?.metadata as { attendanceSheet?: { syncVersion:number } }).attendanceSheet?.syncVersion,2);
    const tombstone = changes[7]?.metadata as { tombstone?: Record<string, unknown> };
    assert.ok(tombstone?.tombstone?.id === studentId);
    assert.equal("firstName" in (tombstone?.tombstone ?? {}), false);
    assert.equal("admissionNumber" in (tombstone?.tombstone ?? {}), false);
  } finally {
    await admin.$executeRaw`DELETE FROM public."Grade" WHERE "organizationId"=${organizationId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."MembershipRole" WHERE "organizationId"=${organizationId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."RolePermission" WHERE "roleId"=${roleId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."Role" WHERE "id"=${roleId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."Organization" WHERE "id"=${organizationId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."User" WHERE "id"=${userId}::uuid`;
    await admin.$disconnect();
  }
});
