import { randomUUID } from "node:crypto";
import type { TenantDatabase, TenantTransaction } from "../auth/tenant-context.js";
import { studentIdentificationCode } from "./student-code.js";
import { recordEnrollmentChange, type EnrollmentSyncRow } from "./enrollment-journal.js";
import { applyAttendanceSheetOperation } from "./attendance-worker.js";
import { applyAssessmentCreateOperation, applyAssessmentGradeOperation } from "./assessment-worker.js";
import { applyTimetableOperation } from "./timetable-worker.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BATCH = 25;

type InboxOperation = {
  id: string;
  idempotencyKey: string;
  payloadHash: string;
  organizationId: string;
  deviceId: string;
  membershipId: string;
  actorUserId: string | null;
  deviceActive: boolean;
  membershipActive: boolean;
  aggregateType: string;
  aggregateId: string;
  operationKind: "CREATE" | "UPDATE" | "DELETE";
  sequence: number;
  baseVersion: number;
  payload: unknown;
};

type StudentPayload = {
  studentCode: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  campusId: string | null;
};

export type SyncWorkerResult = {
  processed: number;
  applied: number;
  failed: number;
};

function parseStudentData(payload: unknown, aggregateId: string): StudentPayload | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;
  const allowed = ["studentCode", "admissionNumber", "firstName", "lastName", "dateOfBirth", "campusId"];
  if (Object.keys(body).some((key) => !allowed.includes(key)) ||
      !["firstName", "lastName"].every((key) => Object.hasOwn(body, key)) ||
      (!Object.hasOwn(body, "studentCode") && !Object.hasOwn(body, "admissionNumber"))) return null;
  // Accept old queued payloads, but never persist or republish admissionNumber.
  // A supplied code must be the canonical code for this immutable aggregate UUID.
  const canonicalStudentCode = studentIdentificationCode(aggregateId);
  const studentCode = typeof body.studentCode === "string"
    ? body.studentCode.trim().toUpperCase()
    : typeof body.admissionNumber === "string" ? canonicalStudentCode : "";
  const firstName = typeof body.firstName === "string" ? body.firstName.trim() : "";
  const lastName = typeof body.lastName === "string" ? body.lastName.trim() : "";
  const dateOfBirth = body.dateOfBirth === undefined || body.dateOfBirth === null || body.dateOfBirth === "" ? null : body.dateOfBirth;
  const campusId = body.campusId === undefined || body.campusId === "" || body.campusId === null ? null : body.campusId;
  if (!/^KLS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(studentCode) ||
      studentCode !== canonicalStudentCode ||
      firstName.length < 1 || firstName.length > 100 || lastName.length < 1 || lastName.length > 100 ||
      (dateOfBirth !== null && (typeof dateOfBirth !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) ||
        Number.isNaN(Date.parse(dateOfBirth)) || new Date(dateOfBirth + "T00:00:00.000Z").toISOString().slice(0, 10) !== dateOfBirth ||
        new Date(dateOfBirth + "T00:00:00.000Z").getTime() > Date.now())) ||
      (campusId !== null && (typeof campusId !== "string" || !UUID.test(campusId)))) return null;
  return { studentCode, firstName, lastName, dateOfBirth: dateOfBirth as string | null, campusId: campusId as string | null };
}

async function audit(
  tx: TenantTransaction,
  operation: InboxOperation,
  action: string,
  reason?: string,
): Promise<void> {
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent"
      ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
    VALUES (
      ${randomUUID()}::uuid, ${operation.organizationId}::uuid, ${operation.actorUserId}::uuid,
      ${action}, 'SyncInboxOperation', ${operation.id},
      jsonb_build_object('deviceId', ${operation.deviceId}::uuid, 'aggregateType', ${operation.aggregateType}::text,
        'aggregateId', ${operation.aggregateId}::uuid, 'sequence', ${operation.sequence}::integer,
        'reason', ${reason ?? null}::text)
    )
  `;
}

async function fail(tx: TenantTransaction, operation: InboxOperation, reason: string): Promise<void> {
  await tx.$queryRaw`
    UPDATE public."SyncInboxOperation" SET "status" = 'FAILED'::"SyncOperationStatus"
    WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${operation.id}::uuid
      AND "status" = 'PENDING'::"SyncOperationStatus"
  `;
  await audit(tx, operation, "sync.operation.rejected", reason);
}

async function recordStudentChange(
  tx: TenantTransaction,
  operation: InboxOperation,
  version: number,
  payload: StudentPayload | null,
  deleted = false,
): Promise<void> {
  const syncOperationId = randomUUID();
  await tx.$queryRaw`
    INSERT INTO public."SyncOperation"
      ("id", "organizationId", "deviceId", "idempotencyKey", "payloadHash", "operationType", "status", "receivedAt", "completedAt")
    VALUES (
      ${syncOperationId}::uuid, ${operation.organizationId}::uuid, ${operation.deviceId}::uuid,
      ${operation.idempotencyKey}, ${operation.payloadHash}, 'PUSH'::"SyncOperationType",
      'COMPLETED'::"SyncOperationStatus", now(), now()
    )
  `;
  if (deleted) {
    // A tombstone intentionally contains no student PII.
    await tx.$queryRaw`
      INSERT INTO public."SyncChange"
        ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata", "createdAt")
      VALUES (
        ${randomUUID()}::uuid, ${operation.organizationId}::uuid, ${syncOperationId}::uuid,
        'student', ${operation.aggregateId}, ${version},
        jsonb_build_object('tombstone', jsonb_build_object(
          'id', ${operation.aggregateId}::uuid, 'version', ${version}::integer, 'deletedAt', now()
        )), now()
      )
    `;
    return;
  }
  if (!payload) throw new Error("Student change payload is missing.");
  await tx.$queryRaw`
    INSERT INTO public."SyncChange"
      ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata", "createdAt")
    VALUES (
      ${randomUUID()}::uuid, ${operation.organizationId}::uuid, ${syncOperationId}::uuid,
      'student', ${operation.aggregateId}, ${version},
      jsonb_build_object('student', jsonb_build_object(
        'id', ${operation.aggregateId}::uuid, 'studentCode', ${payload.studentCode}::text,
        'firstName', ${payload.firstName}::text, 'lastName', ${payload.lastName}::text,
        'dateOfBirth', ${payload.dateOfBirth}::date, 'campusId', ${payload.campusId}::uuid, 'status', 'ACTIVE'::text,
        'syncVersion', ${version}::integer
      )), now()
    )
  `;
}
type EnrollmentCreatePayload = { studentId: string; schoolClassId: string };

function parseEnrollmentCreatePayload(payload: unknown): EnrollmentCreatePayload | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;
  if (Object.keys(body).sort().join(",") !== "schoolClassId,studentId" ||
      typeof body.studentId !== "string" || !UUID.test(body.studentId) ||
      typeof body.schoolClassId !== "string" || !UUID.test(body.schoolClassId)) return null;
  return { studentId: body.studentId, schoolClassId: body.schoolClassId };
}

async function applyEnrollmentCreate(
  tx: TenantTransaction,
  operation: InboxOperation,
): Promise<{ reason: string | null; enrollment: EnrollmentSyncRow | null }> {
  if (operation.sequence !== 1 || operation.baseVersion !== 0) return { reason: "VERSION_CONFLICT", enrollment: null };
  const payload = parseEnrollmentCreatePayload(operation.payload);
  if (!payload) return { reason: "INVALID_ENROLLMENT_PAYLOAD", enrollment: null };

  await tx.$queryRaw`
    SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(
      hashtextextended(${payload.studentId}, 0)
    )) AS advisory_lock
  `;
  const students = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."Student"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "id" = ${payload.studentId}::uuid
      AND "status" = 'ACTIVE'::"StudentStatus"
      AND "deletedAt" IS NULL
    FOR SHARE
  `;
  if (!students.length) return { reason: "STUDENT_NOT_FOUND_OR_INACTIVE", enrollment: null };

  // Lock first, then count in a separate READ COMMITTED statement.
  const classes = await tx.$queryRaw<Array<{ id: string; academicYearId: string; capacity: number | null }>>`
    SELECT cl."id", cl."academicYearId", cl."capacity"
    FROM public."SchoolClass" cl
    INNER JOIN public."AcademicYear" year
      ON year."organizationId" = cl."organizationId" AND year."id" = cl."academicYearId"
    WHERE cl."organizationId" = ${operation.organizationId}::uuid
      AND cl."id" = ${payload.schoolClassId}::uuid
      AND cl."deletedAt" IS NULL
      AND year."deletedAt" IS NULL
      AND year."status" = 'ACTIVE'::"AcademicYearStatus"
    FOR UPDATE OF cl
  `;
  if (!classes.length) return { reason: "CLASS_OR_ACTIVE_YEAR_NOT_FOUND", enrollment: null };
  const schoolClass = classes[0];
  const counts = await tx.$queryRaw<Array<{ enrolledCount: number }>>`
    SELECT COUNT(*)::int AS "enrolledCount"
    FROM public."StudentEnrollment"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "schoolClassId" = ${schoolClass.id}::uuid
      AND "status" = 'ACTIVE'::"EnrollmentStatus"
      AND "deletedAt" IS NULL
  `;
  const enrolledCount = counts[0]?.enrolledCount ?? 0;

  const existing = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."StudentEnrollment"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "studentId" = ${payload.studentId}::uuid
      AND "academicYearId" = ${schoolClass.academicYearId}::uuid
      AND "status" = 'ACTIVE'::"EnrollmentStatus"
      AND "deletedAt" IS NULL
    FOR UPDATE
  `;
  if (existing.length) return { reason: "ACTIVE_ENROLLMENT_ALREADY_EXISTS", enrollment: null };
  if (schoolClass.capacity !== null && enrolledCount >= schoolClass.capacity) {
    return { reason: "CLASS_CAPACITY_REACHED", enrollment: null };
  }

  const rows = await tx.$queryRaw<EnrollmentSyncRow[]>`
    INSERT INTO public."StudentEnrollment"
      ("id","organizationId","studentId","academicYearId","schoolClassId","status","syncVersion","enrolledAt","createdAt","updatedAt")
    VALUES (
      ${operation.aggregateId}::uuid,${operation.organizationId}::uuid,${payload.studentId}::uuid,
      ${schoolClass.academicYearId}::uuid,${payload.schoolClassId}::uuid,
      'ACTIVE'::"EnrollmentStatus",1,now(),now(),now()
    )
    ON CONFLICT DO NOTHING
    RETURNING "id","studentId","academicYearId","schoolClassId","status"::text AS "status",
      "syncVersion","deletedAt","enrolledAt","withdrawnAt","createdAt","updatedAt"
  `;
  if (rows.length !== 1) return { reason: "ENROLLMENT_ALREADY_EXISTS", enrollment: null };
  return { reason: null, enrollment: rows[0] };
}

async function applyEnrollmentWithdraw(
  tx: TenantTransaction,
  operation: InboxOperation,
): Promise<{ reason: string | null; enrollment: EnrollmentSyncRow | null }> {
  if (operation.baseVersion < 1 || operation.sequence !== operation.baseVersion + 1 ||
      !operation.payload || typeof operation.payload !== "object" || Array.isArray(operation.payload) ||
      Object.keys(operation.payload as Record<string, unknown>).length !== 1 ||
      (operation.payload as Record<string, unknown>).status !== "WITHDRAWN") {
    return { reason: "INVALID_ENROLLMENT_WITHDRAWAL", enrollment: null };
  }
  const rows = await tx.$queryRaw<EnrollmentSyncRow[]>`
    UPDATE public."StudentEnrollment"
    SET "status" = 'WITHDRAWN'::"EnrollmentStatus", "withdrawnAt" = now(),
        "syncVersion" = "syncVersion" + 1, "updatedAt" = now()
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "id" = ${operation.aggregateId}::uuid
      AND "syncVersion" = ${operation.baseVersion}
      AND "status" = 'ACTIVE'::"EnrollmentStatus"
      AND "deletedAt" IS NULL
    RETURNING "id","studentId","academicYearId","schoolClassId","status"::text AS "status",
      "syncVersion","deletedAt","enrolledAt","withdrawnAt","createdAt","updatedAt"
  `;
  return rows.length === 1
    ? { reason: null, enrollment: rows[0] }
    : { reason: "VERSION_CONFLICT_OR_ENROLLMENT_NOT_ACTIVE", enrollment: null };
}

async function applyStudentCreate(tx: TenantTransaction, operation: InboxOperation): Promise<string | null> {
  if (operation.sequence !== 1 || operation.baseVersion !== 0) return "VERSION_CONFLICT";
  const payload = parseStudentData(operation.payload, operation.aggregateId);
  if (!payload) return "INVALID_STUDENT_PAYLOAD";

  const duplicateId = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."Student"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "id" = ${operation.aggregateId}::uuid
    LIMIT 1
  `;
  if (duplicateId.length) return "AGGREGATE_ALREADY_EXISTS";

  const duplicateAdmission = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."Student"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "studentCode" = ${payload.studentCode}
    LIMIT 1
  `;
  if (duplicateAdmission.length) return "ADMISSION_NUMBER_ALREADY_USED";

  if (payload.campusId) {
    const campus = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM public."Campus"
      WHERE "organizationId" = ${operation.organizationId}::uuid
        AND "id" = ${payload.campusId}::uuid
      LIMIT 1
    `;
    if (!campus.length) return "CAMPUS_NOT_FOUND";
  }

  await tx.$queryRaw`
    INSERT INTO public."Student"
      ("id", "organizationId", "campusId", "studentCode", "firstName", "lastName",
       "dateOfBirth", "status", "createdAt", "updatedAt")
    VALUES (
      ${operation.aggregateId}::uuid, ${operation.organizationId}::uuid, ${payload.campusId}::uuid,
      ${payload.studentCode}, ${payload.firstName}, ${payload.lastName},
      ${payload.dateOfBirth}::date, 'ACTIVE'::"StudentStatus", now(), now()
    )
  `;
  return null;
}

async function applyStudentUpdate(tx: TenantTransaction, operation: InboxOperation): Promise<{reason:string|null; payload:StudentPayload|null; version:number}> {
  if (operation.baseVersion < 1 || operation.sequence !== operation.baseVersion + 1) return {reason:"VERSION_CONFLICT",payload:null,version:0};
  const payload = parseStudentData(operation.payload, operation.aggregateId);
  if (!payload) return {reason:"INVALID_STUDENT_PAYLOAD",payload:null,version:0};
  if (payload.campusId) {
    const campus = await tx.$queryRaw<Array<{id:string}>>`
      SELECT "id" FROM public."Campus"
      WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${payload.campusId}::uuid LIMIT 1
    `;
    if (!campus.length) return {reason:"CAMPUS_NOT_FOUND",payload:null,version:0};
  }
  const duplicate = await tx.$queryRaw<Array<{id:string}>>`
    SELECT "id" FROM public."Student"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "studentCode" = ${payload.studentCode}
      AND "id" <> ${operation.aggregateId}::uuid AND "deletedAt" IS NULL LIMIT 1
  `;
  if (duplicate.length) return {reason:"ADMISSION_NUMBER_ALREADY_USED",payload:null,version:0};
  const updated = await tx.$queryRaw<Array<{syncVersion:number}>>`
    UPDATE public."Student" SET
      "studentCode" = ${payload.studentCode}, "firstName" = ${payload.firstName},
      "lastName" = ${payload.lastName}, "dateOfBirth" = ${payload.dateOfBirth}::date,
      "campusId" = ${payload.campusId}::uuid, "syncVersion" = "syncVersion" + 1, "updatedAt" = now()
    WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${operation.aggregateId}::uuid
      AND "syncVersion" = ${operation.baseVersion} AND "deletedAt" IS NULL
    RETURNING "syncVersion"
  `;
  return updated.length === 1
    ? {reason:null,payload,version:updated[0].syncVersion}
    : {reason:"VERSION_CONFLICT",payload:null,version:0};
}

async function applyStudentDelete(tx: TenantTransaction, operation: InboxOperation): Promise<{reason:string|null;version:number}> {
  if (operation.baseVersion < 1 || operation.sequence !== operation.baseVersion + 1 ||
      !operation.payload || typeof operation.payload !== "object" || Array.isArray(operation.payload) ||
      Object.keys(operation.payload as Record<string,unknown>).length !== 0) return {reason:"INVALID_DELETE_OPERATION",version:0};
  const deleted = await tx.$queryRaw<Array<{syncVersion:number}>>`
    UPDATE public."Student" SET "deletedAt" = now(), "syncVersion" = "syncVersion" + 1, "updatedAt" = now()
    WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${operation.aggregateId}::uuid
      AND "syncVersion" = ${operation.baseVersion} AND "deletedAt" IS NULL
    RETURNING "syncVersion"
  `;
  return deleted.length === 1
    ? {reason:null,version:deleted[0].syncVersion}
    : {reason:"VERSION_CONFLICT_OR_ALREADY_DELETED",version:0};
}

/**
 * Trusted server-side worker entry point. The organization ID must come from
 * the scheduler's trusted tenant enumeration, never from a browser request.
 * Each claim and domain mutation commit in the same tenant-scoped transaction.
 */
export async function processSyncInboxBatch(
  database: TenantDatabase,
  organizationId: string,
  requestedLimit = MAX_BATCH,
): Promise<SyncWorkerResult> {
  if (!UUID.test(organizationId)) throw new Error("Invalid sync worker tenant.");
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > MAX_BATCH) {
    throw new Error("Invalid sync worker batch size.");
  }

  const result: SyncWorkerResult = { processed: 0, applied: 0, failed: 0 };
  for (let index = 0; index < requestedLimit; index++) {
    const outcome = await database.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_organization_id', ${organizationId}, true),
          set_config('app.current_user_id', '', true),
          set_config('app.current_membership_id', '', true),
          set_config('app.current_session_id', '', true)
      `;
      const rows = await tx.$queryRaw<InboxOperation[]>`
        SELECT inbox."id", inbox."idempotencyKey", inbox."payloadHash", inbox."organizationId",
          device."membershipId", membership."userId" AS "actorUserId",
          (device."revokedAt" IS NULL) AS "deviceActive",
          (membership."status" = 'ACTIVE' AND organization."status" = 'ACTIVE') AS "membershipActive",
          inbox."aggregateType", inbox."aggregateId", inbox."operationKind", inbox."sequence", inbox."baseVersion", inbox."payload"
        FROM public."SyncInboxOperation" inbox
        JOIN public."Device" device
          ON device."organizationId" = inbox."organizationId" AND device."id" = inbox."deviceId"
        JOIN public."Membership" membership
          ON membership."organizationId" = device."organizationId" AND membership."id" = device."membershipId"
        JOIN public."Organization" organization ON organization."id" = inbox."organizationId"
        WHERE inbox."organizationId" = ${organizationId}::uuid
          AND inbox."status" = 'PENDING'::"SyncOperationStatus"
          AND NOT EXISTS (
            SELECT 1 FROM public."SyncInboxOperation" earlier
            WHERE earlier."organizationId" = inbox."organizationId"
              AND earlier."aggregateType" = inbox."aggregateType"
              AND earlier."aggregateId" = inbox."aggregateId"
              AND earlier."sequence" < inbox."sequence"
              AND earlier."status" = 'PENDING'::"SyncOperationStatus"
          )
        ORDER BY inbox."receivedAt", inbox."id"
        LIMIT 1
        FOR UPDATE OF inbox SKIP LOCKED
      `;
      const operation = rows[0];
      if (!operation) return "empty" as const;

      // Rebind tenant-local identity to the device's current membership before
      // evaluating fine-grained RLS and persisted permissions.
      await tx.$queryRaw`
        SELECT set_config('app.current_user_id', ${operation.actorUserId ?? ""}, true),
          set_config('app.current_membership_id', ${operation.membershipId}, true)
      `;

      if (!operation.deviceActive || !operation.membershipActive) {
        await fail(tx, operation, "DEVICE_OR_MEMBERSHIP_INACTIVE");
        return "failed" as const;
      }

      if (operation.aggregateType !== "student" && operation.aggregateType !== "student_enrollment" && operation.aggregateType !== "attendance_sheet" && operation.aggregateType !== "assessment" && operation.aggregateType !== "timetable_slot") {
        await fail(tx, operation, "UNSUPPORTED_AGGREGATE_TYPE");
        return "failed" as const;
      }
      const isCreate = operation.operationKind === "CREATE";
      const isDelete = operation.operationKind === "DELETE";
      if (operation.operationKind !== "CREATE" && operation.operationKind !== "UPDATE" && operation.operationKind !== "DELETE") {
        await fail(tx, operation, "INVALID_OPERATION_KIND");
        return "failed" as const;
      }
      if ((isCreate && (operation.baseVersion !== 0 || operation.sequence !== 1)) ||
          (!isCreate && (operation.baseVersion < 1 || operation.sequence !== operation.baseVersion + 1)) ||
          (isDelete && (!operation.payload || typeof operation.payload !== "object" || Array.isArray(operation.payload) ||
            Object.keys(operation.payload as Record<string, unknown>).length !== 0))) {
        await fail(tx, operation, "INVALID_VERSION_CONTRACT");
        return "failed" as const;
      }
      if ((operation.aggregateType === "student_enrollment" || operation.aggregateType === "assessment") && isDelete) {
        await fail(tx, operation, "INVALID_DOMAIN_DELETE_OPERATION_KIND");
        return "failed" as const;
      }
      let permissions: string[];
      if (operation.aggregateType === "student") {
        permissions = [isCreate ? "student.create" : isDelete ? "student.archive" : "student.update"];
      } else if (operation.aggregateType === "student_enrollment") {
        permissions = [isCreate ? "enrollment.create" : "enrollment.withdraw"];
      } else if (operation.aggregateType === "attendance_sheet") {
        permissions = [isCreate ? "attendance.create" : isDelete ? "attendance.delete" : "attendance.update"];
      } else if (operation.aggregateType === "timetable_slot") {
        permissions = [isCreate ? "timetable.create" : isDelete ? "timetable.delete" : "timetable.update"];
      } else if (isCreate) {
        permissions = ["assessment.create"];
      } else {
        // A complete roster save may insert some grades and update others.
        // Require both permissions so a mixed upsert cannot bypass least privilege.
        permissions = ["grade.create", "grade.update"];
      }
      const grants = await tx.$queryRaw<Array<{ grantedCount: number }>>`
        SELECT COUNT(DISTINCT permission."key")::int AS "grantedCount"
        FROM public."MembershipRole" membership_role
        JOIN public."Role" role ON role."id" = membership_role."roleId"
          AND (role."organizationId" IS NULL OR role."organizationId" = ${organizationId}::uuid)
        JOIN public."RolePermission" role_permission ON role_permission."roleId" = role."id"
        JOIN public."Permission" permission ON permission."id" = role_permission."permissionId"
        WHERE membership_role."organizationId" = ${organizationId}::uuid
          AND membership_role."membershipId" = ${operation.membershipId}::uuid
          AND permission."key" = ANY(${permissions}::text[])
      `;
      if ((grants[0]?.grantedCount ?? 0) !== permissions.length) {
        await fail(tx, operation, "SYNC_PERMISSION_REVOKED");
        return "failed" as const;
      }

      if (operation.aggregateType === "student") {
        let reason: string | null = null;
        let version = 0;
        let payload: StudentPayload | null = null;
        if (isCreate) {
          reason = await applyStudentCreate(tx, operation);
          version = 1;
          payload = parseStudentData(operation.payload, operation.aggregateId);
        } else if (isDelete) {
          const outcome = await applyStudentDelete(tx, operation);
          reason = outcome.reason;
          version = outcome.version;
        } else {
          const outcome = await applyStudentUpdate(tx, operation);
          reason = outcome.reason;
          version = outcome.version;
          payload = outcome.payload;
        }
        if (reason) {
          await fail(tx, operation, reason);
          return "failed" as const;
        }
        await recordStudentChange(tx, operation, version, payload, isDelete);
      } else if (operation.aggregateType === "student_enrollment") {
        const outcome = isCreate
          ? await applyEnrollmentCreate(tx, operation)
          : await applyEnrollmentWithdraw(tx, operation);
        if (outcome.reason || !outcome.enrollment) {
          await fail(tx, operation, outcome.reason ?? "ENROLLMENT_MUTATION_FAILED");
          return "failed" as const;
        }
        await recordEnrollmentChange(tx, organizationId, outcome.enrollment, {
          deviceId: operation.deviceId,
          idempotencyKey: operation.idempotencyKey,
          payloadHash: operation.payloadHash,
        });
      } else if (operation.aggregateType === "attendance_sheet") {
        const reason = await applyAttendanceSheetOperation(tx, operation);
        if (reason) {
          await fail(tx, operation, reason);
          return "failed" as const;
        }
      } else if (operation.aggregateType === "timetable_slot") {
        const reason = await applyTimetableOperation(tx, operation);
        if (reason) {
          await fail(tx, operation, reason);
          return "failed" as const;
        }
      } else {
        const reason = operation.operationKind === "CREATE"
          ? await applyAssessmentCreateOperation(tx, operation)
          : await applyAssessmentGradeOperation(tx, operation);
        if (reason) {
          await fail(tx, operation, reason);
          return "failed" as const;
        }
      }
      await tx.$queryRaw`
        UPDATE public."SyncInboxOperation" SET "status" = 'COMPLETED'::"SyncOperationStatus"
        WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${operation.id}::uuid
          AND "status" = 'PENDING'::"SyncOperationStatus"
      `;
      await audit(tx, operation, "sync.operation.applied");
      return "applied" as const;
    }, { isolationLevel: "ReadCommitted", maxWait: 2_000, timeout: 10_000 });

    if (outcome === "empty") break;
    result.processed++;
    if (outcome === "applied") result.applied++;
    else result.failed++;
  }
  return result;
}
