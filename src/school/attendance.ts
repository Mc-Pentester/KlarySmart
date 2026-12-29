import { createHash, randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type Obj = Record<string, unknown>;
type Status = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUSES: Status[] = ["PRESENT", "ABSENT", "LATE", "EXCUSED"];
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
}
async function readBody(request: Request): Promise<Obj | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("Content-Type") ?? "") || !request.body) return null;
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try { while (true) { const { done, value } = await reader.read(); if (done) break; total += value.byteLength; if (total > 32768) { await reader.cancel(); return null; } chunks.push(value); } }
  catch { return null; } finally { reader.releaseLock(); }
  try { const bytes = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; } const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Obj : null; } catch { return null; }
}
function sameOrigin(request: Request): boolean { const origin = request.headers.get("Origin"); try { return !!origin && origin === new URL(request.url).origin; } catch { return false; } }
function validDate(value: unknown): value is string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false; const date = new Date(value + "T00:00:00Z"); return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value; }
function validRecords(value: unknown): value is Array<{ enrollmentId: string; status: Status; reason?: string }> {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) return false;
  return value.every((item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return false;
    const row = item as Obj;
    return typeof row.enrollmentId === "string" && UUID.test(row.enrollmentId)
      && typeof row.status === "string" && STATUSES.includes(row.status as Status)
      && (row.reason === undefined || (typeof row.reason === "string" && row.reason.length <= 500));
  });
}
async function validateClassAndEnrollments(tx: Parameters<TenantRoute>[2], organizationId: string, classId: string, date: string, records: Array<{ enrollmentId: string; status: Status; reason?: string }>) {
  await tx.$queryRaw<unknown[]> `SELECT pg_advisory_xact_lock(hashtextextended(${organizationId + classId + date}, 0))`;
  const classes = await tx.$queryRaw<Array<{ id: string; academicYearId: string; startsOn: string; endsOn: string }>> `
    SELECT cl."id", cl."academicYearId", ay."startsOn"::text AS "startsOn", ay."endsOn"::text AS "endsOn"
    FROM public."SchoolClass" cl
    JOIN public."AcademicYear" ay ON ay."organizationId" = cl."organizationId" AND ay."id" = cl."academicYearId"
    WHERE cl."id" = ${classId}::uuid AND cl."organizationId" = ${organizationId}::uuid
    FOR UPDATE OF cl`;
  if (!classes.length) return { ok: false as const, error: json(404, { error: "Classe introuvable dans cet établissement." }) };
  const schoolClass = classes[0];
  if (date < schoolClass.startsOn.slice(0, 10) || date > schoolClass.endsOn.slice(0, 10)) return { ok: false as const, error: json(400, { error: "Date hors de l'année scolaire de la classe." }) };
  const ids = records.map((record) => record.enrollmentId);
  if (new Set(ids).size !== ids.length) return { ok: false as const, error: json(400, { error: "Un élève apparaît plusieurs fois dans la feuille." }) };
  const enrolled = await tx.$queryRaw<Array<{ id: string }>> `
    SELECT e."id" FROM public."StudentEnrollment" e
    WHERE e."organizationId" = ${organizationId}::uuid AND e."schoolClassId" = ${classId}::uuid
      AND e."academicYearId" = ${schoolClass.academicYearId}::uuid AND e."status" = 'ACTIVE'
    ORDER BY e."id" FOR SHARE`;
  const expectedIds = enrolled.map((row) => row.id).sort();
  const submittedIds = [...ids].sort();
  if (expectedIds.length !== submittedIds.length || expectedIds.some((id, index) => id !== submittedIds[index])) {
    return { ok: false as const, error: json(400, { error: "La feuille doit couvrir exactement tous les élèves actuellement inscrits dans cette classe." }) };
  }
  return { ok: true as const, schoolClass };
}
const list: TenantRoute = async (request, context, tx) => {
  const params = new URL(request.url).searchParams; const classId = params.get("classId"); const date = params.get("date");
  if (!classId || !UUID.test(classId) || !validDate(date)) return json(400, { error: "Classe et date valides obligatoires." });
  const rows = await tx.$queryRaw<unknown[]> `
    SELECT e."id" AS "enrollmentId", s."id" AS "studentId", s."studentCode", s."firstName", s."lastName",
      ar."id" AS "attendanceId", ar."status"::text AS "status", ar."reason", ar."updatedAt"
    FROM public."StudentEnrollment" e
    JOIN public."Student" s ON s."organizationId" = e."organizationId" AND s."id" = e."studentId"
    LEFT JOIN public."AttendanceRecord" ar ON ar."organizationId" = e."organizationId" AND ar."enrollmentId" = e."id" AND ar."attendanceDate" = ${date}::date\n      AND EXISTS (SELECT 1 FROM public."AttendanceSheet" active_sheet WHERE active_sheet."organizationId" = ar."organizationId" AND active_sheet."id" = ar."sheetId" AND active_sheet."deletedAt" IS NULL)
    WHERE e."organizationId" = ${context.organizationId}::uuid AND e."schoolClassId" = ${classId}::uuid AND e."status" = 'ACTIVE'
    ORDER BY s."lastName", s."firstName", s."studentCode"`;
  const counts = await tx.$queryRaw<Array<{ total: number; present: number; absent: number; late: number; excused: number; unmarked: number }>> `
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE ar."status" = 'PRESENT')::int AS present,
      count(*) FILTER (WHERE ar."status" = 'ABSENT')::int AS absent,
      count(*) FILTER (WHERE ar."status" = 'LATE')::int AS late,
      count(*) FILTER (WHERE ar."status" = 'EXCUSED')::int AS excused,
      count(*) FILTER (WHERE ar."id" IS NULL)::int AS unmarked
    FROM public."StudentEnrollment" e
    LEFT JOIN public."AttendanceRecord" ar ON ar."organizationId" = e."organizationId" AND ar."enrollmentId" = e."id" AND ar."attendanceDate" = ${date}::date\n      AND EXISTS (SELECT 1 FROM public."AttendanceSheet" active_sheet WHERE active_sheet."organizationId" = ar."organizationId" AND active_sheet."id" = ar."sheetId" AND active_sheet."deletedAt" IS NULL)
    WHERE e."organizationId" = ${context.organizationId}::uuid AND e."schoolClassId" = ${classId}::uuid AND e."status" = 'ACTIVE'`;
  return json(200, { records: rows, summary: counts[0] ?? { total: 0, present: 0, absent: 0, late: 0, excused: 0, unmarked: 0 }, date, classId });
};
async function save(request: Request, context: Parameters<TenantRoute>[1], tx: Parameters<TenantRoute>[2], correction: boolean): Promise<Response> {
  if (request.method !== (correction ? "PATCH" : "POST")) return json(405, { error: "Méthode non autorisée." });
  if (!sameOrigin(request)) return json(403, { error: "Origine non autorisée." });
  const body = await readBody(request);
  if (!body || Object.keys(body).sort().join(",") !== "classId,date,records" || typeof body.classId !== "string" || !UUID.test(body.classId) || !validDate(body.date) || !validRecords(body.records)) return json(400, { error: "Feuille de présence invalide." });
  const checked = await validateClassAndEnrollments(tx, context.organizationId, body.classId, body.date, body.records);
  if (!checked.ok) return checked.error;
  const existing = await tx.$queryRaw<Array<{ id: string; enrollmentId: string; status: string; reason: string | null }>> `
    SELECT record."id", record."enrollmentId", record."status"::text AS "status", record."reason"
    FROM public."AttendanceRecord" record
    INNER JOIN public."AttendanceSheet" sheet
      ON sheet."organizationId" = record."organizationId" AND sheet."id" = record."sheetId"
      AND sheet."deletedAt" IS NULL AND sheet."schoolClassId" = ${body.classId}::uuid
      AND sheet."attendanceDate" = ${body.date}::date
    WHERE record."organizationId" = ${context.organizationId}::uuid
      AND record."attendanceDate" = ${body.date}::date
      AND record."enrollmentId" = ANY(${body.records.map((record) => record.enrollmentId)}::uuid[])`;
  if (!correction && existing.length) return json(409, { error: "Une feuille existe déjà pour au moins un élève. Utilisez la correction pour modifier les données.", existing: existing.length });
  if (correction && existing.length === 0) return json(409, { error: "Aucune feuille existante à corriger pour cette classe et cette date." });
  let sheetId: string;
  if (correction) {
    const sheets = await tx.$queryRaw<Array<{ id: string }>>`
      UPDATE public."AttendanceSheet"
      SET "syncVersion" = "syncVersion" + 1, "updatedByUserId" = ${context.userId}::uuid, "updatedAt" = now()
      WHERE "organizationId" = ${context.organizationId}::uuid
        AND "schoolClassId" = ${body.classId}::uuid AND "attendanceDate" = ${body.date}::date
        AND "deletedAt" IS NULL
      RETURNING "id"`;
    if (sheets.length !== 1) return json(409, { error: "La feuille de présence est introuvable ou a changé. Rechargez-la avant de corriger." });
    sheetId = sheets[0].id;
  } else {
    const sheets = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public."AttendanceSheet"
        ("id", "organizationId", "schoolClassId", "attendanceDate", "recordedByUserId")
      VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${body.classId}::uuid, ${body.date}::date, ${context.userId}::uuid)
      RETURNING "id"`;
    if (sheets.length !== 1) return json(409, { error: "Impossible de créer la feuille de présence." });
    sheetId = sheets[0].id;
  }
  const before = new Map(existing.map((record) => [record.enrollmentId, record]));
  for (const record of body.records) {
    const old = before.get(record.enrollmentId);
    if (correction && old) {
      await tx.$queryRaw<unknown[]> `
        UPDATE public."AttendanceRecord" SET "status" = ${record.status}::public."AttendanceStatus", "reason" = ${record.reason?.trim() || null},
          "updatedByUserId" = ${context.userId}::uuid, "updatedAt" = now()
        WHERE "organizationId" = ${context.organizationId}::uuid AND "sheetId" = ${sheetId}::uuid
          AND "enrollmentId" = ${record.enrollmentId}::uuid AND "attendanceDate" = ${body.date}::date`;
      await tx.$queryRaw<unknown[]> `
        INSERT INTO public."AuditEvent" ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
        VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid, 'attendance.correct', 'AttendanceRecord', ${old.id}, ${JSON.stringify({ date: body.date, before: { status: old.status, reason: old.reason }, after: { status: record.status, reason: record.reason?.trim() || null } })}::jsonb)`;
    } else {
      const inserted = await tx.$queryRaw<Array<{ id: string }>> `
        INSERT INTO public."AttendanceRecord" ("id", "organizationId", "sheetId", "enrollmentId", "attendanceDate", "status", "reason", "recordedByUserId")
        VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${sheetId}::uuid, ${record.enrollmentId}::uuid, ${body.date}::date, ${record.status}::public."AttendanceStatus", ${record.reason?.trim() || null}, ${context.userId}::uuid)
        ON CONFLICT ("organizationId","enrollmentId","attendanceDate")
        DO UPDATE SET "sheetId" = EXCLUDED."sheetId", "status" = EXCLUDED."status",
          "reason" = EXCLUDED."reason", "recordedByUserId" = EXCLUDED."recordedByUserId",
          "updatedByUserId" = NULL, "updatedAt" = now()
        RETURNING "id"`;
      await tx.$queryRaw<unknown[]> `
        INSERT INTO public."AuditEvent" ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
        VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid, 'attendance.record', 'AttendanceRecord', ${inserted[0].id}, ${JSON.stringify({ date: body.date, status: record.status, reason: record.reason?.trim() || null })}::jsonb)`;
    }
  }
  const sheetRows = await tx.$queryRaw<Array<{ id:string; schoolClassId:string; attendanceDate:string; syncVersion:number; createdAt:Date|string; updatedAt:Date|string; records:unknown }>>`
    SELECT sheet."id", sheet."schoolClassId", sheet."attendanceDate"::text AS "attendanceDate",
      sheet."syncVersion", sheet."createdAt", sheet."updatedAt",
      COALESCE(jsonb_agg(jsonb_build_object('enrollmentId', record."enrollmentId",
        'status', record."status"::text, 'reason', record."reason") ORDER BY record."enrollmentId")
        FILTER (WHERE record."id" IS NOT NULL), '[]'::jsonb) AS "records"
    FROM public."AttendanceSheet" sheet
    LEFT JOIN public."AttendanceRecord" record
      ON record."organizationId" = sheet."organizationId" AND record."sheetId" = sheet."id"
    WHERE sheet."organizationId" = ${context.organizationId}::uuid AND sheet."id" = ${sheetId}::uuid
    GROUP BY sheet."id"`;
  if(sheetRows.length!==1)throw new Error("Attendance sheet journal source is missing.");
  const sheet=sheetRows[0];
  const metadata={attendanceSheet:{id:sheet.id,schoolClassId:sheet.schoolClassId,attendanceDate:sheet.attendanceDate,
    syncVersion:sheet.syncVersion,createdAt:new Date(sheet.createdAt).toISOString(),updatedAt:new Date(sheet.updatedAt).toISOString(),
    records:sheet.records}};
  const syncOperationId=randomUUID();
  const idempotencyKey=randomUUID();
  const payloadHash=createHash("sha256").update(JSON.stringify(metadata)).digest("hex");
  await tx.$queryRaw`
    INSERT INTO public."SyncOperation"
      ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
    VALUES (${syncOperationId}::uuid,${context.organizationId}::uuid,NULL,${idempotencyKey},${payloadHash},
      'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now(),now())`;
  await tx.$queryRaw`
    INSERT INTO public."SyncChange"
      ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
    VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${syncOperationId}::uuid,
      'attendance_sheet',${sheetId},${sheet.syncVersion},${JSON.stringify(metadata)}::jsonb,now())`;
  return json(200, { saved: body.records.length, corrected: correction, date: body.date });
}
const create: TenantRoute = (request, context, tx) => save(request, context, tx, false);
const update: TenantRoute = (request, context, tx) => save(request, context, tx, true);
export function createAttendanceRouteHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  const protect = (permission: string, route: TenantRoute) => createTenantContextMiddleware(auth, database, requirePermissions([permission], route));
  return { list: protect("attendance.read", list), create: protect("attendance.create", create), update: protect("attendance.update", update) };
}
