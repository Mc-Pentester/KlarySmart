import { randomUUID } from "node:crypto";
import type { TenantTransaction } from "../auth/tenant-context.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUSES = new Set(["PRESENT", "ABSENT", "LATE", "EXCUSED"]);

export interface AttendanceSheetInboxOperation {
  id: string;
  idempotencyKey: string;
  payloadHash: string;
  organizationId: string;
  deviceId: string;
  actorUserId: string | null;
  aggregateId: string;
  operationKind: "CREATE" | "UPDATE" | "DELETE";
  sequence: number;
  baseVersion: number;
  payload: unknown;
}

type AttendanceInput = { enrollmentId: string; status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED"; reason: string | null };
type AttendancePayload = { classId: string; attendanceDate: string; records: AttendanceInput[] };

function parsePayload(value: unknown): AttendancePayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).sort().join(",") !== "attendanceDate,classId,records" ||
      typeof body.classId !== "string" || !UUID.test(body.classId) ||
      typeof body.attendanceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.attendanceDate) ||
      Number.isNaN(Date.parse(body.attendanceDate)) ||
      new Date(body.attendanceDate + "T00:00:00.000Z").toISOString().slice(0, 10) !== body.attendanceDate ||
      !Array.isArray(body.records) || body.records.length < 1 || body.records.length > 500) return null;
  const records: AttendanceInput[] = [];
  const seen = new Set<string>();
  for (const item of body.records) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some((key) => !["enrollmentId", "status", "reason"].includes(key)) ||
        typeof row.enrollmentId !== "string" || !UUID.test(row.enrollmentId) ||
        typeof row.status !== "string" || !STATUSES.has(row.status) ||
        (row.reason !== undefined && row.reason !== null && (typeof row.reason !== "string" || row.reason.length > 500)) ||
        seen.has(row.enrollmentId)) return null;
    seen.add(row.enrollmentId);
    records.push({ enrollmentId: row.enrollmentId, status: row.status as AttendanceInput["status"],
      reason: typeof row.reason === "string" && row.reason.trim() ? row.reason.trim() : null });
  }
  return { classId: body.classId, attendanceDate: body.attendanceDate, records };
}

async function recordChange(
  tx: TenantTransaction,
  operation: AttendanceSheetInboxOperation,
  sheet: { id: string; classId: string; attendanceDate: string; syncVersion: number },
): Promise<void> {
  const timestamps=await tx.$queryRaw<Array<{createdAt:Date|string;updatedAt:Date|string}>>`
    SELECT "createdAt","updatedAt" FROM public."AttendanceSheet"
    WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${sheet.id}::uuid
  `;
  if(timestamps.length!==1)throw new Error("Attendance sheet journal source is missing.");
  const records=await tx.$queryRaw<AttendanceInput[]>`
    SELECT "enrollmentId","status"::text AS "status","reason" FROM public."AttendanceRecord"
    WHERE "organizationId" = ${operation.organizationId}::uuid AND "sheetId" = ${sheet.id}::uuid
    ORDER BY "enrollmentId"
  `;
  const syncOperationId = randomUUID();
  const metadata = { attendanceSheet: { id: sheet.id, schoolClassId: sheet.classId,
    attendanceDate: sheet.attendanceDate, syncVersion: sheet.syncVersion,
    createdAt:new Date(timestamps[0].createdAt).toISOString(),updatedAt:new Date(timestamps[0].updatedAt).toISOString(),records } };
  await tx.$queryRaw`
    INSERT INTO public."SyncOperation"
      ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
    VALUES (${syncOperationId}::uuid,${operation.organizationId}::uuid,${operation.deviceId}::uuid,
      ${operation.idempotencyKey},${operation.payloadHash},'PUSH'::"SyncOperationType",
      'COMPLETED'::"SyncOperationStatus",now(),now())
  `;
  await tx.$queryRaw`
    INSERT INTO public."SyncChange"
      ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
    VALUES (${randomUUID()}::uuid,${operation.organizationId}::uuid,${syncOperationId}::uuid,
      'attendance_sheet',${sheet.id},${sheet.syncVersion},${JSON.stringify(metadata)}::jsonb,now())
  `;
}

export async function applyAttendanceSheetOperation(
  tx: TenantTransaction,
  operation: AttendanceSheetInboxOperation,
): Promise<string | null> {
  const isDelete = operation.operationKind === "DELETE";
  const isCreate = operation.operationKind === "CREATE";
  if (isDelete) {
    if (operation.baseVersion < 1 || operation.sequence !== operation.baseVersion + 1 ||
        !operation.payload || typeof operation.payload !== "object" || Array.isArray(operation.payload) ||
        Object.keys(operation.payload as Record<string, unknown>).length !== 0) {
      return "ATTENDANCE_SHEET_VERSION_CONFLICT";
    }
    const sheets = await tx.$queryRaw<Array<{ syncVersion: number }>>`
      SELECT "syncVersion" FROM public."AttendanceSheet"
      WHERE "organizationId" = ${operation.organizationId}::uuid
        AND "id" = ${operation.aggregateId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (sheets.length !== 1 || sheets[0].syncVersion !== operation.baseVersion) {
      return "ATTENDANCE_SHEET_VERSION_CONFLICT";
    }
    const version = operation.baseVersion + 1;
    const deleted = await tx.$queryRaw<Array<{ deletedAt: Date | string }>>`
      UPDATE public."AttendanceSheet"
      SET "deletedAt" = now(), "syncVersion" = ${version},
          "updatedByUserId" = ${operation.actorUserId}::uuid, "updatedAt" = now()
      WHERE "organizationId" = ${operation.organizationId}::uuid
        AND "id" = ${operation.aggregateId}::uuid AND "deletedAt" IS NULL
      RETURNING "deletedAt"
    `;
    if (deleted.length !== 1) return "ATTENDANCE_SHEET_VERSION_CONFLICT";
    const deletedAt = new Date(deleted[0].deletedAt).toISOString();
    await tx.$queryRaw`
      INSERT INTO public."AuditEvent"
        ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
      VALUES (${randomUUID()}::uuid,${operation.organizationId}::uuid,${operation.actorUserId}::uuid,
        'attendance.sheet.delete','AttendanceSheet',${operation.aggregateId},
        ${JSON.stringify({ syncVersion: version })}::jsonb)
    `;
    const syncOperationId = randomUUID();
    await tx.$queryRaw`
      INSERT INTO public."SyncOperation"
        ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
      VALUES (${syncOperationId}::uuid,${operation.organizationId}::uuid,${operation.deviceId}::uuid,
        ${operation.idempotencyKey},${operation.payloadHash},'PUSH'::"SyncOperationType",
        'COMPLETED'::"SyncOperationStatus",now(),now())
    `;
    await tx.$queryRaw`
      INSERT INTO public."SyncChange"
        ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
      VALUES (${randomUUID()}::uuid,${operation.organizationId}::uuid,${syncOperationId}::uuid,
        'attendance_sheet',${operation.aggregateId},${version},
        ${JSON.stringify({ tombstone: { id: operation.aggregateId, version, deletedAt } })}::jsonb,now())
    `;
    return null;
  }
  if ((isCreate && (operation.sequence !== 1 || operation.baseVersion !== 0)) ||
      (!isCreate && (operation.baseVersion < 1 || operation.sequence !== operation.baseVersion + 1))) {
    return "ATTENDANCE_SHEET_VERSION_CONFLICT";
  }
  const payload = parsePayload(operation.payload);
  if (!payload) return "INVALID_ATTENDANCE_SHEET_PAYLOAD";

  const classes = await tx.$queryRaw<Array<{ id: string; academicYearId: string; startsOn: string; endsOn: string }>>`
    SELECT cl."id", cl."academicYearId", ay."startsOn"::text AS "startsOn", ay."endsOn"::text AS "endsOn"
    FROM public."SchoolClass" cl
    JOIN public."AcademicYear" ay
      ON ay."organizationId" = cl."organizationId" AND ay."id" = cl."academicYearId"
    WHERE cl."organizationId" = ${operation.organizationId}::uuid
      AND cl."id" = ${payload.classId}::uuid AND cl."deletedAt" IS NULL AND ay."deletedAt" IS NULL
    FOR UPDATE OF cl
  `;
  if (!classes.length) return "ATTENDANCE_CLASS_NOT_FOUND";
  const schoolClass = classes[0];
  if (payload.attendanceDate < schoolClass.startsOn.slice(0, 10) ||
      payload.attendanceDate > schoolClass.endsOn.slice(0, 10)) return "ATTENDANCE_DATE_OUTSIDE_ACADEMIC_YEAR";

  const enrolled = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT e."id" FROM public."StudentEnrollment" e
    WHERE e."organizationId" = ${operation.organizationId}::uuid
      AND e."schoolClassId" = ${payload.classId}::uuid AND e."academicYearId" = ${schoolClass.academicYearId}::uuid
      AND e."status" = 'ACTIVE'::"EnrollmentStatus"
    ORDER BY e."id" FOR SHARE
  `;
  const expected = enrolled.map((row) => row.id).sort();
  const submitted = payload.records.map((row) => row.enrollmentId).sort();
  if (expected.length !== submitted.length || expected.some((id, index) => id !== submitted[index])) {
    return "ATTENDANCE_ROSTER_MISMATCH";
  }

  let version = 1;
  if (isCreate) {
    const existing = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM public."AttendanceSheet"
      WHERE "organizationId" = ${operation.organizationId}::uuid
        AND "schoolClassId" = ${payload.classId}::uuid AND "attendanceDate" = ${payload.attendanceDate}::date
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (existing.length) return "ATTENDANCE_SHEET_ALREADY_EXISTS";
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public."AttendanceSheet"
        ("id","organizationId","schoolClassId","attendanceDate","syncVersion","recordedByUserId")
      VALUES (${operation.aggregateId}::uuid,${operation.organizationId}::uuid,${payload.classId}::uuid,
        ${payload.attendanceDate}::date,1,${operation.actorUserId}::uuid)
      RETURNING "id"
    `;
    if (inserted.length !== 1) return "ATTENDANCE_SHEET_CREATE_FAILED";
    for (const record of payload.records) {
      await tx.$queryRaw`
        INSERT INTO public."AttendanceRecord"
          ("id","organizationId","sheetId","enrollmentId","attendanceDate","status","reason","recordedByUserId")
        VALUES (${randomUUID()}::uuid,${operation.organizationId}::uuid,${operation.aggregateId}::uuid,
          ${record.enrollmentId}::uuid,${payload.attendanceDate}::date,
          ${record.status}::public."AttendanceStatus",${record.reason},${operation.actorUserId}::uuid)
      `;
    }
  } else {
    const sheets = await tx.$queryRaw<Array<{ id: string; syncVersion: number }>>`
      SELECT "id","syncVersion" FROM public."AttendanceSheet"
      WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${operation.aggregateId}::uuid
        AND "schoolClassId" = ${payload.classId}::uuid AND "attendanceDate" = ${payload.attendanceDate}::date
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (sheets.length !== 1 || sheets[0].syncVersion !== operation.baseVersion) return "ATTENDANCE_SHEET_VERSION_CONFLICT";
    version = operation.baseVersion + 1;
    for (const record of payload.records) {
      const updated = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE public."AttendanceRecord"
        SET "status" = ${record.status}::public."AttendanceStatus", "reason" = ${record.reason},
          "updatedByUserId" = ${operation.actorUserId}::uuid, "updatedAt" = now()
        WHERE "organizationId" = ${operation.organizationId}::uuid
          AND "sheetId" = ${operation.aggregateId}::uuid AND "enrollmentId" = ${record.enrollmentId}::uuid
        RETURNING "id"
      `;
      if (updated.length !== 1) return "ATTENDANCE_RECORD_SET_INCOMPLETE";
    }
    await tx.$queryRaw`
      UPDATE public."AttendanceSheet"
      SET "syncVersion" = ${version}, "updatedByUserId" = ${operation.actorUserId}::uuid, "updatedAt" = now()
      WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${operation.aggregateId}::uuid
    `;
  }

  await tx.$queryRaw`
    INSERT INTO public."AuditEvent"
      ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${operation.organizationId}::uuid,${operation.actorUserId}::uuid,
      ${isCreate ? "attendance.sheet.record" : "attendance.sheet.correct"},${"AttendanceSheet"},${operation.aggregateId},
      ${JSON.stringify({ classId: payload.classId, date: payload.attendanceDate, records: payload.records.length, syncVersion: version })}::jsonb)
  `;
  await recordChange(tx, operation, { id: operation.aggregateId, classId: payload.classId,
    attendanceDate: payload.attendanceDate, syncVersion: version });
  return null;
}
