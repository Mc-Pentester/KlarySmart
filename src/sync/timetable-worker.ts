import { randomUUID } from "node:crypto";
import type { TenantTransaction } from "../auth/tenant-context.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export interface TimetableInboxOperation {
  id: string; idempotencyKey: string; payloadHash: string; organizationId: string;
  deviceId: string; actorUserId: string | null; aggregateId: string;
  operationKind: "CREATE" | "UPDATE" | "DELETE"; sequence: number; baseVersion: number; payload: unknown;
}
type TimetablePayload = {
  academicYearId: string; schoolClassId: string; subjectId: string;
  teacherId: string; classroomId: string; weekday: number; startsAt: string; endsAt: string;
};
const fields = ["academicYearId","schoolClassId","subjectId","teacherId","classroomId","weekday","startsAt","endsAt"];
function parsePayload(value: unknown): TimetablePayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== fields.slice().sort().join(",") ||
      fields.slice(0,5).some(key => typeof row[key] !== "string" || !UUID.test(row[key] as string)) ||
      !Number.isInteger(row.weekday) || Number(row.weekday) < 1 || Number(row.weekday) > 6 ||
      typeof row.startsAt !== "string" || !/^([01]\\d|2[0-3]):[0-5]\\d$/.test(row.startsAt) ||
      typeof row.endsAt !== "string" || !/^([01]\\d|2[0-3]):[0-5]\\d$/.test(row.endsAt) || row.startsAt >= row.endsAt) return null;
  return row as unknown as TimetablePayload;
}
async function journal(tx: TenantTransaction, op: TimetableInboxOperation, version: number, deleted = false): Promise<void> {
  const syncOperationId = randomUUID();
  await tx.$queryRaw`
    INSERT INTO public."SyncOperation"
      ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
    VALUES (${syncOperationId}::uuid,${op.organizationId}::uuid,${op.deviceId}::uuid,
      ${op.idempotencyKey},${op.payloadHash},'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now(),now())
  `;
  const metadata = deleted ? { tombstone: { id: op.aggregateId, version } } : { timetableSlot: { id: op.aggregateId, syncVersion: version } };
  await tx.$queryRaw`
    INSERT INTO public."SyncChange" ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
    VALUES (${randomUUID()}::uuid,${op.organizationId}::uuid,${syncOperationId}::uuid,
      'timetable_slot',${op.aggregateId},${version},${JSON.stringify(metadata)}::jsonb,now())
  `;
}
export async function applyTimetableOperation(tx: TenantTransaction, op: TimetableInboxOperation): Promise<string | null> {
  const create = op.operationKind === "CREATE", remove = op.operationKind === "DELETE";
  if ((create && (op.sequence !== 1 || op.baseVersion !== 0)) ||
      (!create && (op.baseVersion < 1 || op.sequence !== op.baseVersion + 1)) ||
      (remove && (!op.payload || typeof op.payload !== "object" || Array.isArray(op.payload) || Object.keys(op.payload as object).length !== 0))) return "TIMETABLE_VERSION_CONFLICT";
  const current = create ? [] : await tx.$queryRaw<Array<{syncVersion:number}>>`
    SELECT "syncVersion" FROM public."TimetableSlot"
    WHERE "organizationId"=${op.organizationId}::uuid AND "id"=${op.aggregateId}::uuid FOR UPDATE
  `;
  if (!create && (current.length !== 1 || current[0].syncVersion !== op.baseVersion)) return "TIMETABLE_VERSION_CONFLICT";
  const version = op.sequence;
  if (remove) {
    const rows = await tx.$queryRaw<Array<{id:string}>>`
      DELETE FROM public."TimetableSlot" WHERE "organizationId"=${op.organizationId}::uuid
        AND "id"=${op.aggregateId}::uuid AND "syncVersion"=${op.baseVersion} RETURNING "id"
    `;
    if (rows.length !== 1) return "TIMETABLE_VERSION_CONFLICT";
    await journal(tx, op, version, true);
    return null;
  }
  const payload = parsePayload(op.payload);
  if (!payload) return "INVALID_TIMETABLE_PAYLOAD";
  const refs = await tx.$queryRaw<Array<{valid:boolean}>>`
    SELECT (EXISTS(SELECT 1 FROM public."SchoolClass" cl JOIN public."AcademicYear" ay
      ON ay."organizationId"=cl."organizationId" AND ay."id"=cl."academicYearId"
      WHERE cl."organizationId"=${op.organizationId}::uuid AND cl."id"=${payload.schoolClassId}::uuid
      AND cl."academicYearId"=${payload.academicYearId}::uuid AND ay."status"='ACTIVE')
      AND EXISTS(SELECT 1 FROM public."ClassSubject" cs WHERE cs."organizationId"=${op.organizationId}::uuid
      AND cs."schoolClassId"=${payload.schoolClassId}::uuid AND cs."academicYearId"=${payload.academicYearId}::uuid
      AND cs."subjectId"=${payload.subjectId}::uuid)
      AND EXISTS(SELECT 1 FROM public."TeachingStaff" WHERE "organizationId"=${op.organizationId}::uuid
      AND "id"=${payload.teacherId}::uuid AND "active")
      AND EXISTS(SELECT 1 FROM public."Classroom" WHERE "organizationId"=${op.organizationId}::uuid
      AND "id"=${payload.classroomId}::uuid AND "active")) AS valid
  `;
  if (!refs[0]?.valid) return "TIMETABLE_REFERENCE_INVALID";
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${op.organizationId},0))`;
  const conflicts = await tx.$queryRaw<Array<{kind:string}>>`
    SELECT CASE WHEN "schoolClassId"=${payload.schoolClassId}::uuid THEN 'class'
      WHEN "teacherId"=${payload.teacherId}::uuid THEN 'teacher' ELSE 'room' END AS kind
    FROM public."TimetableSlot" WHERE "organizationId"=${op.organizationId}::uuid
      AND "academicYearId"=${payload.academicYearId}::uuid AND "weekday"=${payload.weekday}::smallint
      AND (${op.aggregateId}::uuid IS NULL OR "id"<>${op.aggregateId}::uuid)
      AND "startsAt"<${payload.endsAt}::time AND "endsAt">${payload.startsAt}::time
      AND ("schoolClassId"=${payload.schoolClassId}::uuid OR "teacherId"=${payload.teacherId}::uuid
        OR "classroomId"=${payload.classroomId}::uuid) LIMIT 1
  `;
  if (conflicts.length) return "TIMETABLE_" + conflicts[0].kind.toUpperCase() + "_CONFLICT";
  if (create) {
    await tx.$queryRaw`
      INSERT INTO public."TimetableSlot" ("id","organizationId","academicYearId","schoolClassId","subjectId","teacherId","classroomId","weekday","startsAt","endsAt","createdByUserId","syncVersion")
      VALUES (${op.aggregateId}::uuid,${op.organizationId}::uuid,${payload.academicYearId}::uuid,${payload.schoolClassId}::uuid,
        ${payload.subjectId}::uuid,${payload.teacherId}::uuid,${payload.classroomId}::uuid,${payload.weekday}::smallint,
        ${payload.startsAt}::time,${payload.endsAt}::time,${op.actorUserId}::uuid,1)
    `;
  } else {
    const rows = await tx.$queryRaw<Array<{syncVersion:number}>>`
      UPDATE public."TimetableSlot" SET "academicYearId"=${payload.academicYearId}::uuid,
        "schoolClassId"=${payload.schoolClassId}::uuid,"subjectId"=${payload.subjectId}::uuid,
        "teacherId"=${payload.teacherId}::uuid,"classroomId"=${payload.classroomId}::uuid,
        "weekday"=${payload.weekday}::smallint,"startsAt"=${payload.startsAt}::time,
        "endsAt"=${payload.endsAt}::time,"syncVersion"=${version},"updatedAt"=now()
      WHERE "organizationId"=${op.organizationId}::uuid AND "id"=${op.aggregateId}::uuid
        AND "syncVersion"=${op.baseVersion} RETURNING "syncVersion"
    `;
    if (rows.length !== 1) return "TIMETABLE_VERSION_CONFLICT";
  }
  await journal(tx, op, version);
  return null;
}
