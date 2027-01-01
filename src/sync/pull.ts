import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";
import { loadAssessmentSnapshot } from "./assessment-snapshot.js";
import { loadReportCardSnapshot } from "./report-card-snapshot.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
const MAX_BODY_BYTES = 8 * 1024;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 50;

type CursorState = { v: 2; organizationId: string; deviceId: string; sequence: string };
type LegacyCursorState = { v: 1; organizationId: string; deviceId: string; after: string; id: string };
type ReportCardPageCursor = { v: 1; organizationId: string; deviceId: string; sequence: string; issuedAt: string; lastId: string; snapshotCursor: string };
type ChangeRow = { id: string; entityType: string; entityId: string; changeVersion: number; sequence: bigint | string; metadata: unknown; createdAt: Date | string };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  try {
    return !!origin && new URL(origin).origin === origin && origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readBody(request: Request): Promise<unknown | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type") ?? "") || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function cursorKey(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

function signCursor(state: CursorState, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cursorKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64url"), encrypted.toString("base64url"), tag.toString("base64url")].join(".");
}

function signReportCardPageCursor(state: ReportCardPageCursor, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cursorKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  return [iv.toString("base64url"), encrypted.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}
function verifyReportCardPageCursor(value: string, secret: string, organizationId: string, deviceId: string): ReportCardPageCursor | null {
  if (value.length > 1024 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return null;
  const [encodedIv, encodedPayload, encodedTag] = value.split(".");
  try {
    const iv = Buffer.from(encodedIv, "base64url"), encrypted = Buffer.from(encodedPayload, "base64url"), tag = Buffer.from(encodedTag, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || encrypted.length < 2 || encrypted.length > 512) return null;
    const decipher = createDecipheriv("aes-256-gcm", cursorKey(secret), iv);
    decipher.setAuthTag(tag);
    const decoded = JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8")) as Record<string, unknown>;
    if (Object.keys(decoded).sort().join(",") !== "deviceId,issuedAt,lastId,organizationId,sequence,snapshotCursor,v" || decoded.v !== 1 ||
      decoded.organizationId !== organizationId || decoded.deviceId !== deviceId ||
      typeof decoded.sequence !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(decoded.sequence) ||
      BigInt(decoded.sequence) > 9223372036854775807n || typeof decoded.issuedAt !== "string" ||
      decoded.issuedAt.length > 64 || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(decoded.issuedAt) ||
      typeof decoded.lastId !== "string" || !UUID.test(decoded.lastId) || typeof decoded.snapshotCursor !== "string" || decoded.snapshotCursor.length > 1024) return null;
    const snapshotState = verifyCursor(decoded.snapshotCursor, secret, organizationId, deviceId);
    if (!snapshotState || snapshotState.v !== 2 || snapshotState.sequence !== decoded.sequence) return null;
    return decoded as ReportCardPageCursor;
  } catch { return null; }
}
function verifyCursor(value: string, secret: string, organizationId: string, deviceId: string): CursorState | LegacyCursorState | null {
  if (value.length > 1024 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return null;
  const [encodedIv, encodedPayload, encodedTag] = value.split(".");
  try {
    const iv = Buffer.from(encodedIv, "base64url");
    const encrypted = Buffer.from(encodedPayload, "base64url");
    const tag = Buffer.from(encodedTag, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || encrypted.length < 2 || encrypted.length > 512) return null;
    const decipher = createDecipheriv("aes-256-gcm", cursorKey(secret), iv);
    decipher.setAuthTag(tag);
    const decoded = JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8")) as Record<string, unknown>;
    if (decoded.organizationId !== organizationId || decoded.deviceId !== deviceId) return null;
    if (decoded.v === 2 && Object.keys(decoded).sort().join(",") === "deviceId,organizationId,sequence,v" && typeof decoded.sequence === "string" && /^(0|[1-9][0-9]{0,18})$/.test(decoded.sequence) && BigInt(decoded.sequence) <= 9223372036854775807n) return decoded as CursorState;
    if (decoded.v === 1 && Object.keys(decoded).sort().join(",") === "after,deviceId,id,organizationId,v" && typeof decoded.after === "string" && typeof decoded.id === "string" && (decoded.id === ZERO_UUID || UUID.test(decoded.id))) {
      const date = new Date(decoded.after);
      if (!Number.isNaN(date.getTime()) && date.toISOString() === decoded.after) return decoded as LegacyCursorState;
    }
    return null;
  } catch { return null; }
}

function parseRequest(value: unknown): { deviceId: string; cursor: string | null; limit: number; attendanceSheets:boolean; assessmentGrades:boolean; reportCards:boolean; guardians:boolean } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => !["deviceId", "cursor", "limit", "attendanceSheets", "assessmentGrades", "reportCards", "guardians"].includes(key)) ||
      typeof body.deviceId !== "string" || !UUID.test(body.deviceId) ||
      (body.cursor !== undefined && body.cursor !== null && (typeof body.cursor !== "string" || body.cursor.length > 1024)) ||
      (body.limit !== undefined && (!Number.isInteger(body.limit) || (body.limit as number) < 1 || (body.limit as number) > MAX_LIMIT)) || (body.attendanceSheets !== undefined && body.attendanceSheets !== true) || (body.assessmentGrades !== undefined && body.assessmentGrades !== true) || (body.reportCards !== undefined && body.reportCards !== true) || (body.guardians !== undefined && body.guardians !== true)) return null;
  return { deviceId: body.deviceId, cursor: typeof body.cursor === "string" ? body.cursor : null, limit: (body.limit as number | undefined) ?? DEFAULT_LIMIT, attendanceSheets: body.attendanceSheets === true, assessmentGrades: body.assessmentGrades === true, reportCards: body.reportCards === true, guardians: body.guardians === true };
}

async function hasTenantPermission(
  tx: Parameters<TenantRoute>[2],
  organizationId: string,
  membershipId: string,
  permissionKey: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ allowed: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM public."MembershipRole" membership_role
      INNER JOIN public."Role" role
        ON role."id" = membership_role."roleId"
       AND (role."organizationId" IS NULL OR role."organizationId" = ${organizationId}::uuid)
      INNER JOIN public."RolePermission" role_permission ON role_permission."roleId" = role."id"
      INNER JOIN public."Permission" permission ON permission."id" = role_permission."permissionId"
      WHERE membership_role."organizationId" = ${organizationId}::uuid
        AND membership_role."membershipId" = ${membershipId}::uuid
        AND permission."key" = ${permissionKey}
    ) AS "allowed"
  `;
  return rows[0]?.allowed === true;
}
const pullRoute = (secret: string | undefined): TenantRoute => async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) return json(503, { error: "Synchronisation temporairement indisponible.", code: "SYNC_CURSOR_SECRET_MISSING" });
  const parsed = parseRequest(await readBody(request));
  if (!parsed) return json(400, { error: "Requête de synchronisation invalide." });

  const devices = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."Device"
    WHERE "organizationId" = ${context.organizationId}::uuid
      AND "membershipId" = ${context.membershipId}::uuid
      AND "id" = ${parsed.deviceId}::uuid AND "revokedAt" IS NULL
    FOR SHARE
  `;
  if (devices.length !== 1) return json(403, { error: "Appareil non autorisé ou révoqué.", code: "DEVICE_REVOKED" });

  const verified = parsed.cursor
    ? verifyCursor(parsed.cursor, secret, context.organizationId, parsed.deviceId)
    : { v: 2 as const, organizationId: context.organizationId, deviceId: parsed.deviceId, sequence: "0" };
  if (!verified) return json(400, { error: "Curseur invalide ou incompatible avec cet appareil.", code: "SYNC_CURSOR_INVALID" });
  let state: CursorState;
  if (verified.v === 1) {
    if (verified.id === ZERO_UUID) {
      state = { v: 2, organizationId: context.organizationId, deviceId: parsed.deviceId, sequence: "0" };
    } else {
      const legacy = await tx.$queryRaw<Array<{ sequence: bigint | string }>>`
        SELECT "sequence" FROM public."SyncChange"
        WHERE "organizationId" = ${context.organizationId}::uuid AND "id" = ${verified.id}::uuid
        LIMIT 1
      `;
      if (legacy.length !== 1) return json(400, { error: "Curseur invalide ou incompatible avec cet appareil.", code: "SYNC_CURSOR_INVALID" });
      state = { v: 2, organizationId: context.organizationId, deviceId: parsed.deviceId, sequence: String(legacy[0].sequence) };
    }
  } else state = verified;

  const canReadStudents = await hasTenantPermission(tx, context.organizationId, context.membershipId, "student.read");
  const canReadCampus = await hasTenantPermission(tx, context.organizationId, context.membershipId, "campus.read");
  const canReadAcademicYear = await hasTenantPermission(tx, context.organizationId, context.membershipId, "academic_year.read");
  const canReadClasses = await hasTenantPermission(tx, context.organizationId, context.membershipId, "class.read");
  const canReadSubjects = await hasTenantPermission(tx, context.organizationId, context.membershipId, "subject.read");
  const canReadClassSubjects = canReadClasses && canReadSubjects && canReadAcademicYear;
  const canReadEnrollments = await hasTenantPermission(tx, context.organizationId, context.membershipId, "enrollment.read")
    && canReadClasses && canReadAcademicYear;
  const canReadAttendance = parsed.attendanceSheets && await hasTenantPermission(tx, context.organizationId, context.membershipId, "attendance.read") && canReadEnrollments;
  const canReadAssessments = parsed.assessmentGrades && await hasTenantPermission(tx, context.organizationId, context.membershipId, "assessment.read") && await hasTenantPermission(tx, context.organizationId, context.membershipId, "grade.read");
  const canReadReportCards = parsed.reportCards && await hasTenantPermission(tx, context.organizationId, context.membershipId, "report.academic.read");
  const canReadGuardians = parsed.guardians && await hasTenantPermission(tx, context.organizationId, context.membershipId, "guardian.read") && canReadStudents;
  const canReadTimetable = await hasTenantPermission(tx, context.organizationId, context.membershipId, "timetable.read");
  const rows = await tx.$queryRaw<ChangeRow[]>`
    SELECT change."id", change."entityType", change."entityId", change."changeVersion",
      change."sequence", change."metadata", change."createdAt"
    FROM public."SyncChange" change
    INNER JOIN public."SyncOperation" operation
      ON operation."organizationId" = change."organizationId" AND operation."id" = change."operationId"
    WHERE change."organizationId" = ${context.organizationId}::uuid
      AND ((${canReadStudents}::boolean AND change."entityType" = 'student') OR (${canReadCampus}::boolean AND change."entityType" = 'campus') OR (${canReadAcademicYear}::boolean AND change."entityType" = 'academic_year') OR (${canReadClasses}::boolean AND change."entityType" = 'school_class') OR (${canReadSubjects}::boolean AND change."entityType" = 'subject') OR (${canReadClassSubjects}::boolean AND change."entityType" = 'class_subject') OR (${canReadEnrollments}::boolean AND change."entityType" = 'student_enrollment') OR (${canReadAttendance}::boolean AND change."entityType" = 'attendance_sheet') OR (${canReadAssessments}::boolean AND change."entityType" = 'assessment') OR (${canReadTimetable}::boolean AND change."entityType" = 'timetable_slot') OR (${canReadReportCards}::boolean AND change."entityType" = 'report_card') OR (${canReadGuardians}::boolean AND change."entityType" = 'guardian' AND EXISTS (SELECT 1 FROM public."StudentGuardian" guardian_link INNER JOIN public."Student" linked_student ON linked_student."organizationId"=guardian_link."organizationId" AND linked_student."id"=guardian_link."studentId" WHERE guardian_link."organizationId"=change."organizationId" AND guardian_link."guardianId"::text=change."entityId" AND linked_student."deletedAt" IS NULL)) OR (${canReadGuardians}::boolean AND change."entityType" = 'student_guardian' AND ((change."metadata"->'studentGuardian'->>'deleted' = 'true' AND EXISTS (SELECT 1 FROM public."Student" linked_student WHERE linked_student."organizationId"=change."organizationId" AND linked_student."id"::text=split_part(change."entityId",':',1) AND linked_student."deletedAt" IS NULL)) OR EXISTS (SELECT 1 FROM public."StudentGuardian" guardian_link INNER JOIN public."Student" linked_student ON linked_student."organizationId"=guardian_link."organizationId" AND linked_student."id"=guardian_link."studentId" WHERE guardian_link."organizationId"=change."organizationId" AND (guardian_link."studentId"::text || ':' || guardian_link."guardianId"::text)=change."entityId" AND linked_student."deletedAt" IS NULL))))
      AND operation."operationType" = 'PUSH'::"SyncOperationType"
      AND operation."status" = 'COMPLETED'::"SyncOperationStatus"
      AND change."sequence" > ${state.sequence}::bigint
      -- Do not advance a legacy client beyond an entity it cannot apply.
      AND change."sequence" < COALESCE((
        SELECT MIN(unsupported."sequence")
        FROM public."SyncChange" unsupported
        INNER JOIN public."SyncOperation" unsupported_operation
          ON unsupported_operation."organizationId" = unsupported."organizationId"
          AND unsupported_operation."id" = unsupported."operationId"
        WHERE unsupported."organizationId" = ${context.organizationId}::uuid
          AND unsupported."sequence" > ${state.sequence}::bigint
          AND (unsupported."entityType" NOT IN ('student', 'campus', 'academic_year', 'school_class', 'subject', 'class_subject', 'student_enrollment', 'attendance_sheet', 'assessment', 'timetable_slot', 'report_card', 'guardian', 'student_guardian') OR (NOT ${canReadStudents}::boolean AND unsupported."entityType" = 'student') OR (NOT ${canReadCampus}::boolean AND unsupported."entityType" = 'campus') OR (NOT ${canReadAcademicYear}::boolean AND unsupported."entityType" = 'academic_year') OR (NOT ${canReadClasses}::boolean AND unsupported."entityType" = 'school_class') OR (NOT ${canReadSubjects}::boolean AND unsupported."entityType" = 'subject') OR (NOT ${canReadClassSubjects}::boolean AND unsupported."entityType" = 'class_subject') OR (NOT ${canReadEnrollments}::boolean AND unsupported."entityType" = 'student_enrollment') OR (NOT ${canReadAttendance}::boolean AND unsupported."entityType" = 'attendance_sheet') OR (NOT ${canReadAssessments}::boolean AND unsupported."entityType" = 'assessment') OR (NOT ${canReadTimetable}::boolean AND unsupported."entityType" = 'timetable_slot') OR (NOT ${canReadReportCards}::boolean AND unsupported."entityType" = 'report_card') OR (NOT ${canReadGuardians}::boolean AND unsupported."entityType" IN ('guardian', 'student_guardian')))
          AND unsupported_operation."operationType" = 'PUSH'::"SyncOperationType"
          AND unsupported_operation."status" = 'COMPLETED'::"SyncOperationStatus"
      ), 9223372036854775807::bigint)
    ORDER BY change."sequence" ASC
    LIMIT ${parsed.limit + 1}
  `;
  const hasMore = rows.length > parsed.limit;
  const page = rows.slice(0, parsed.limit);
  const last = page[page.length - 1];
  const nextState: CursorState = last
    ? { v: 2, organizationId: context.organizationId, deviceId: parsed.deviceId, sequence: String(last.sequence) }
    : state;
  const nextCursor = signCursor(nextState, secret);

  await tx.$executeRaw!`
    UPDATE public."Device" SET "lastSeenAt" = now()
    WHERE "organizationId" = ${context.organizationId}::uuid
      AND "membershipId" = ${context.membershipId}::uuid
      AND "id" = ${parsed.deviceId}::uuid AND "revokedAt" IS NULL
  `;

  return json(200, {
    changes: page.map((change) => ({
      id: change.id,
      sequence: String(change.sequence),
      entityType: change.entityType,
      entityId: change.entityId,
      changeVersion: change.changeVersion,
      data: change.metadata,
      createdAt: new Date(change.createdAt).toISOString(),
    })),
    nextCursor,
    hasMore,
    enrollmentsReadable: canReadEnrollments,
    attendanceReadable: canReadAttendance,
    assessmentsReadable: canReadAssessments,
    reportCardsReadable: canReadReportCards,
    guardiansReadable: canReadGuardians,
    timetableReadable: canReadTimetable,
  });
};

export function createSyncPullHandler(
  auth: Pick<AuthHttpService, "authenticate">,
  database: TenantDatabase,
  cursorSecret: string | undefined,
) {
  return createTenantContextMiddleware(
    auth,
    database,
    requirePermissions(["sync.pull"], pullRoute(cursorSecret)),
  );
}

type SnapshotStudentRow = { id: string; studentCode: string; firstName: string; lastName: string; dateOfBirth: Date | string | null; campusId: string | null; status: string; syncVersion: number };
type SnapshotCampusRow = { id: string; name: string; code: string; syncVersion: number; createdAt: Date | string; updatedAt: Date | string };
type SnapshotAcademicYearRow = { id: string; name: string; startsOn: Date | string; endsOn: Date | string; status: string; syncVersion: number; createdAt: Date | string; updatedAt: Date | string };
type SnapshotSchoolClassRow = { id: string; academicYearId: string; campusId: string | null; name: string; code: string; educationStage: string; gradeLevel: string; capacity: number | null; syncVersion: number; createdAt: Date | string; updatedAt: Date | string };
type SnapshotSubjectRow = { id: string; code: string; name: string; syncVersion: number; createdAt: Date | string; updatedAt: Date | string };
type SnapshotClassSubjectRow = { schoolClassId: string; academicYearId: string; subjectId: string; syncVersion: number; createdAt: Date | string; updatedAt: Date | string };
type SnapshotEnrollmentRow = { id: string; studentId: string; academicYearId: string; schoolClassId: string; status: string; syncVersion: number; enrolledAt: Date | string; withdrawnAt: Date | string | null; createdAt: Date | string; updatedAt: Date | string };
type SnapshotAttendanceSheetRow = { id: string; schoolClassId: string; attendanceDate: Date | string; syncVersion: number; createdAt: Date | string; updatedAt: Date | string; records: unknown };
type SnapshotGuardianRefRow = { id:string; syncVersion:number; updatedAt:Date|string };
type SnapshotStudentGuardianRow = { studentId:string; guardianId:string; syncVersion:number; updatedAt:Date|string };

const snapshotRoute = (secret: string | undefined): TenantRoute => async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) return json(503, { error: "Synchronisation temporairement indisponible.", code: "SYNC_CURSOR_SECRET_MISSING" });
  const body = await readBody(request);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body as Record<string, unknown>).some(key => !["deviceId", "academicYearsOnly", "catalogOnly", "enrollmentsOnly", "attendanceOnly", "attendanceSheets", "assessmentsOnly", "reportCardsOnly", "guardiansOnly", "timetableOnly", "reportCardsPageCursor", "reportCardsPagination"].includes(key)) ||
      typeof (body as Record<string, unknown>).deviceId !== "string" ||
      !UUID.test((body as Record<string, unknown>).deviceId as string) ||
      ((body as Record<string, unknown>).reportCardsPageCursor !== undefined && (typeof (body as Record<string, unknown>).reportCardsPageCursor !== "string" || ((body as Record<string, unknown>).reportCardsPageCursor as string).length > 1024 || (body as Record<string, unknown>).reportCardsOnly !== true || (body as Record<string, unknown>).reportCardsPagination !== true)) ||
      ((body as Record<string, unknown>).reportCardsPagination !== undefined && ((body as Record<string, unknown>).reportCardsPagination !== true || (body as Record<string, unknown>).reportCardsOnly !== true)) ||
      ((body as Record<string, unknown>).academicYearsOnly !== undefined && (body as Record<string, unknown>).academicYearsOnly !== true) || ((body as Record<string, unknown>).catalogOnly !== undefined && (body as Record<string, unknown>).catalogOnly !== true) || ((body as Record<string, unknown>).enrollmentsOnly !== undefined && (body as Record<string, unknown>).enrollmentsOnly !== true) || ((body as Record<string, unknown>).attendanceOnly !== undefined && (body as Record<string, unknown>).attendanceOnly !== true) || ((body as Record<string, unknown>).attendanceSheets !== undefined && (body as Record<string, unknown>).attendanceSheets !== true) || ((body as Record<string, unknown>).assessmentsOnly !== undefined && (body as Record<string, unknown>).assessmentsOnly !== true) || ((body as Record<string, unknown>).reportCardsOnly !== undefined && (body as Record<string, unknown>).reportCardsOnly !== true) || ((body as Record<string, unknown>).guardiansOnly !== undefined && (body as Record<string, unknown>).guardiansOnly !== true) || ((body as Record<string, unknown>).timetableOnly !== undefined && (body as Record<string, unknown>).timetableOnly !== true) || [((body as Record<string, unknown>).academicYearsOnly === true),((body as Record<string, unknown>).catalogOnly === true),((body as Record<string, unknown>).enrollmentsOnly === true),((body as Record<string, unknown>).attendanceOnly === true),((body as Record<string, unknown>).assessmentsOnly === true),((body as Record<string, unknown>).reportCardsOnly === true),((body as Record<string, unknown>).guardiansOnly === true),((body as Record<string, unknown>).timetableOnly === true)].filter(Boolean).length > 1) {
    return json(400, { error: "Requête de snapshot invalide." });
  }
  const deviceId = (body as { deviceId: string }).deviceId;
  const academicYearsOnly = (body as { academicYearsOnly?: boolean }).academicYearsOnly === true;
  const catalogOnly = (body as { catalogOnly?: boolean }).catalogOnly === true;
  const enrollmentsOnly = (body as { enrollmentsOnly?: boolean }).enrollmentsOnly === true;
  const attendanceOnly = (body as { attendanceOnly?: boolean }).attendanceOnly === true;
  const attendanceSheetsCapability = (body as { attendanceSheets?: boolean }).attendanceSheets === true;
  const assessmentsOnly = (body as { assessmentsOnly?: boolean }).assessmentsOnly === true;
  const reportCardsOnly = (body as { reportCardsOnly?: boolean }).reportCardsOnly === true;
  const guardiansOnly = (body as { guardiansOnly?: boolean }).guardiansOnly === true;
  const timetableOnly = (body as { timetableOnly?: boolean }).timetableOnly === true;
  const reportCardsPagination = (body as Record<string, unknown>).reportCardsPagination === true;
  const reportCardsPageCursorValue = (body as Record<string, unknown>).reportCardsPageCursor as string | undefined;
  const devices = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."Device"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "membershipId" = ${context.membershipId}::uuid
      AND "id" = ${deviceId}::uuid AND "revokedAt" IS NULL
    FOR SHARE
  `;
  if (devices.length !== 1) return json(403, { error: "Appareil non autorisé ou révoqué.", code: "DEVICE_REVOKED" });
  const canReadStudents = await hasTenantPermission(tx, context.organizationId, context.membershipId, "student.read");
  if (!reportCardsOnly && !guardiansOnly && !timetableOnly && !canReadStudents) return json(403, { error: "Permission de lecture des élèves requise." });
  const canReadAcademicYear = await hasTenantPermission(tx, context.organizationId, context.membershipId, "academic_year.read");
  const canReadAssessments = assessmentsOnly && await hasTenantPermission(tx, context.organizationId, context.membershipId, "assessment.read") && await hasTenantPermission(tx, context.organizationId, context.membershipId, "grade.read");
  const canReadReportCards = reportCardsOnly && await hasTenantPermission(tx, context.organizationId, context.membershipId, "report.academic.read");
  const canReadGuardians = guardiansOnly && canReadStudents && await hasTenantPermission(tx, context.organizationId, context.membershipId, "guardian.read");
  const canReadTimetable = timetableOnly && await hasTenantPermission(tx, context.organizationId, context.membershipId, "timetable.read");
  if (assessmentsOnly && !canReadAssessments) return json(403, { error: "Permissions de lecture des évaluations et des notes requises." });
  if (reportCardsOnly && !canReadReportCards) return json(403, { error: "Permission de lecture des bulletins requise." });
  if (guardiansOnly && !canReadGuardians) return json(403, { error: "Permissions de lecture des responsables et des élèves requises." });
  if (timetableOnly && !canReadTimetable) return json(403, { error: "Permission timetable.read requise." });
  if (academicYearsOnly && !canReadAcademicYear) return json(403, { error: "Permission de lecture des années académiques requise." });
  const reportCardsPageState = reportCardsPageCursorValue
    ? verifyReportCardPageCursor(reportCardsPageCursorValue, secret, context.organizationId, deviceId)
    : null;
  if (reportCardsPageCursorValue && !reportCardsPageState) return json(400, { error: "Curseur de pagination des bulletins invalide.", code: "REPORT_CARD_SNAPSHOT_CURSOR_INVALID" });
  const highWater = reportCardsPageState
    ? [{ sequence: reportCardsPageState.sequence }]
    : await tx.$queryRaw<Array<{ sequence: bigint | string }>>`
        SELECT public.lock_sync_journal_state(${context.organizationId}::uuid) AS "sequence"
      `;
  const students = academicYearsOnly || catalogOnly || enrollmentsOnly || attendanceOnly || assessmentsOnly || reportCardsOnly || guardiansOnly || timetableOnly ? [] : await tx.$queryRaw<SnapshotStudentRow[]>`
    SELECT "id", "studentCode", "firstName", "lastName", "dateOfBirth", "campusId",
      "status"::text AS "status", "syncVersion"
    FROM public."Student"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL
    ORDER BY "id" ASC
    LIMIT 5001
  `;
  const canReadCampus = !academicYearsOnly && !catalogOnly && !enrollmentsOnly && !attendanceOnly && !assessmentsOnly && !reportCardsOnly && !guardiansOnly && !timetableOnly && await hasTenantPermission(tx, context.organizationId, context.membershipId, "campus.read");
  const campuses = canReadCampus ? await tx.$queryRaw<SnapshotCampusRow[]>`
    SELECT "id", "name", "code", "syncVersion", "createdAt", "updatedAt"
    FROM public."Campus"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL
    ORDER BY "id" ASC
    LIMIT 5001
  ` : [];
  const academicYears = !catalogOnly && !enrollmentsOnly && !attendanceOnly && !assessmentsOnly && !reportCardsOnly && !guardiansOnly && !timetableOnly && canReadAcademicYear ? await tx.$queryRaw<SnapshotAcademicYearRow[]>`
    SELECT "id", "name", "startsOn", "endsOn", "status"::text AS "status", "syncVersion", "createdAt", "updatedAt"
    FROM public."AcademicYear"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL
    ORDER BY "id" ASC
    LIMIT 5001
  ` : [];
  const canReadClasses = !academicYearsOnly && !assessmentsOnly && !guardiansOnly && !timetableOnly && await hasTenantPermission(tx, context.organizationId, context.membershipId, "class.read");
  const canReadSubjects = !academicYearsOnly && !assessmentsOnly && !guardiansOnly && !timetableOnly && await hasTenantPermission(tx, context.organizationId, context.membershipId, "subject.read");
  const classes = !enrollmentsOnly && !attendanceOnly && !reportCardsOnly && !guardiansOnly && canReadClasses ? await tx.$queryRaw<SnapshotSchoolClassRow[]>`
    SELECT "id","academicYearId","campusId","name","code","educationStage","gradeLevel","capacity","syncVersion","createdAt","updatedAt"
    FROM public."SchoolClass" WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL ORDER BY "id" ASC LIMIT 5001
  ` : [];
  const subjects = !enrollmentsOnly && !attendanceOnly && !reportCardsOnly && !guardiansOnly && canReadSubjects ? await tx.$queryRaw<SnapshotSubjectRow[]>`
    SELECT "id","code","name","syncVersion","createdAt","updatedAt" FROM public."Subject"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL ORDER BY "id" ASC LIMIT 5001
  ` : [];
  const classSubjects = !enrollmentsOnly && !attendanceOnly && !reportCardsOnly && !guardiansOnly && canReadClasses && canReadSubjects && canReadAcademicYear ? await tx.$queryRaw<SnapshotClassSubjectRow[]>`
    SELECT "schoolClassId","academicYearId","subjectId","syncVersion","createdAt","updatedAt" FROM public."ClassSubject"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL ORDER BY "schoolClassId","academicYearId","subjectId" LIMIT 5001
  ` : [];
  const canReadEnrollments = !academicYearsOnly && !catalogOnly && !reportCardsOnly && !guardiansOnly
    && await hasTenantPermission(tx, context.organizationId, context.membershipId, "enrollment.read")
    && canReadClasses && canReadAcademicYear;
  const canReadAttendance = !guardiansOnly && (attendanceOnly || attendanceSheetsCapability) && await hasTenantPermission(tx, context.organizationId, context.membershipId, "attendance.read") && canReadEnrollments;
  if (attendanceOnly && !canReadAttendance) return json(403, { error: "Permission de lecture des présences et des inscriptions requise." });
  const enrollments = canReadEnrollments && !attendanceOnly && !assessmentsOnly && !reportCardsOnly ? await tx.$queryRaw<SnapshotEnrollmentRow[]>`
    SELECT "id","studentId","academicYearId","schoolClassId","status"::text AS "status","syncVersion",
      "enrolledAt","withdrawnAt","createdAt","updatedAt"
    FROM public."StudentEnrollment"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL
    ORDER BY "id" ASC
    LIMIT 5001
  ` : [];
  const attendanceSheets = canReadAttendance && !academicYearsOnly && !catalogOnly && !enrollmentsOnly && !assessmentsOnly && !reportCardsOnly ? await tx.$queryRaw<SnapshotAttendanceSheetRow[]>`
    SELECT sheet."id", sheet."schoolClassId", sheet."attendanceDate"::text AS "attendanceDate",
      sheet."syncVersion", sheet."createdAt", sheet."updatedAt",
      COALESCE(jsonb_agg(jsonb_build_object('enrollmentId', record."enrollmentId",
        'status', record."status"::text, 'reason', record."reason") ORDER BY record."enrollmentId")
        FILTER (WHERE record."id" IS NOT NULL), '[]'::jsonb) AS "records"
    FROM public."AttendanceSheet" sheet
    LEFT JOIN public."AttendanceRecord" record
      ON record."organizationId" = sheet."organizationId" AND record."sheetId" = sheet."id"
    WHERE sheet."organizationId" = ${context.organizationId}::uuid
      AND sheet."deletedAt" IS NULL
    GROUP BY sheet."id"
    ORDER BY sheet."attendanceDate" DESC, sheet."id" ASC
    LIMIT 5001
  ` : [];
  const guardians = canReadGuardians ? await tx.$queryRaw<SnapshotGuardianRefRow[]>`
    SELECT guardian."id",guardian."syncVersion",guardian."updatedAt"
    FROM public."Guardian" guardian
    WHERE guardian."organizationId"=${context.organizationId}::uuid
      AND EXISTS (SELECT 1 FROM public."StudentGuardian" link INNER JOIN public."Student" student
        ON student."organizationId"=link."organizationId" AND student."id"=link."studentId"
        WHERE link."organizationId"=guardian."organizationId" AND link."guardianId"=guardian."id" AND student."deletedAt" IS NULL)
    ORDER BY guardian."id" ASC LIMIT 5001
  ` : [];
  const studentGuardians = canReadGuardians ? await tx.$queryRaw<SnapshotStudentGuardianRow[]>`
    SELECT link."studentId",link."guardianId",link."syncVersion",link."updatedAt"
    FROM public."StudentGuardian" link INNER JOIN public."Student" student
      ON student."organizationId"=link."organizationId" AND student."id"=link."studentId"
    WHERE link."organizationId"=${context.organizationId}::uuid AND student."deletedAt" IS NULL
    ORDER BY link."studentId",link."guardianId" LIMIT 5001
  ` : [];
  const assessments = assessmentsOnly && canReadAssessments ? await loadAssessmentSnapshot(tx, context.organizationId) : [];
  const slots = timetableOnly && canReadTimetable ? await tx.$queryRaw<Array<{id:string;syncVersion:number;academicYearId:string;schoolClassId:string;subjectId:string;teacherId:string;classroomId:string;className:string;subjectName:string;teacherName:string;roomName:string;weekday:number;startsAt:string;endsAt:string}>>`SELECT slot."id",slot."syncVersion",slot."academicYearId",slot."schoolClassId",slot."subjectId",slot."teacherId",slot."classroomId",school_class."name" AS "className",subject."name" AS "subjectName",teacher."firstName" || chr(32) || teacher."lastName" AS "teacherName",room."name" AS "roomName",slot."weekday",left(slot."startsAt"::text,5) AS "startsAt",left(slot."endsAt"::text,5) AS "endsAt" FROM public."TimetableSlot" slot INNER JOIN public."SchoolClass" school_class ON school_class."organizationId"=slot."organizationId" AND school_class."id"=slot."schoolClassId" INNER JOIN public."Subject" subject ON subject."organizationId"=slot."organizationId" AND subject."id"=slot."subjectId" INNER JOIN public."TeachingStaff" teacher ON teacher."organizationId"=slot."organizationId" AND teacher."id"=slot."teacherId" INNER JOIN public."Classroom" room ON room."organizationId"=slot."organizationId" AND room."id"=slot."classroomId" WHERE slot."organizationId"=${context.organizationId}::uuid ORDER BY slot."academicYearId",slot."weekday",slot."startsAt",slot."id" LIMIT 5001` : [];
  const reportCardsPage = reportCardsOnly && canReadReportCards
    ? await loadReportCardSnapshot(tx, context.organizationId, reportCardsPageState ? { issuedAt: reportCardsPageState.issuedAt, id: reportCardsPageState.lastId } : null, reportCardsPagination ? 200 : 5000)
    : { cards: [], hasMore: false, next: null };
  if (reportCardsOnly && !reportCardsPagination && reportCardsPage.hasMore) return json(413, { error: "Snapshot trop volumineux pour cette version du client.", code: "SYNC_SNAPSHOT_TOO_LARGE", maximum: 5000 });
  if (slots.length > 5000) return json(413, { error: "Snapshot du planning trop volumineux.", code: "SYNC_SNAPSHOT_TOO_LARGE", maximum: 5000 });
  if (students.length > 5000 || campuses.length > 5000 || academicYears.length > 5000 || classes.length > 5000 || subjects.length > 5000 || classSubjects.length > 5000 || enrollments.length > 5000 || attendanceSheets.length > 5000 || guardians.length > 5000 || studentGuardians.length > 5000 || assessments.length > 5000) return json(413, { error: "Snapshot trop volumineux pour le lot initial.", code: "SYNC_SNAPSHOT_TOO_LARGE", maximum: 5000 });
  await tx.$executeRaw!`
    UPDATE public."Device" SET "lastSeenAt" = now()
    WHERE "organizationId" = ${context.organizationId}::uuid AND "membershipId" = ${context.membershipId}::uuid
      AND "id" = ${deviceId}::uuid AND "revokedAt" IS NULL
  `;
  const snapshotSequence = String(highWater[0]?.sequence ?? 0);
  const cursor = reportCardsPageState?.snapshotCursor ?? signCursor({ v: 2, organizationId: context.organizationId, deviceId, sequence: snapshotSequence }, secret);
  const reportCardsNextCursor = reportCardsPagination && reportCardsPage.hasMore && reportCardsPage.next
    ? signReportCardPageCursor({ v: 1, organizationId: context.organizationId, deviceId, sequence: snapshotSequence,
        issuedAt: reportCardsPage.next.issuedAt, lastId: reportCardsPage.next.id, snapshotCursor: cursor }, secret)
    : null;
  const catalogComplete = !reportCardsOnly && !guardiansOnly && canReadClasses && canReadSubjects && canReadAcademicYear;
  return json(200, { students, campuses, academicYears, classes, subjects, classSubjects, enrollments, attendanceSheets, guardians, studentGuardians, guardiansReadable:canReadGuardians, assessments, assessmentsReadable: canReadAssessments, reportCards: reportCardsPage.cards, reportCardsReadable: canReadReportCards, reportCardsHasMore: reportCardsPage.hasMore, reportCardsNextCursor, reportCardsPagination, reportCardsSnapshotCursor: cursor, enrollmentsComplete: canReadEnrollments, attendanceReadable: canReadAttendance, cursor, snapshotSequence: String(highWater[0]?.sequence ?? 0), complete: true, catalogOnly, enrollmentsOnly, attendanceOnly, assessmentsOnly, reportCardsOnly, timetableOnly, timetableReadable: canReadTimetable, slots, catalogComplete });
};

export function createSyncSnapshotHandler(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase, cursorSecret: string | undefined) {
  return createTenantContextMiddleware(auth, database, requirePermissions(["sync.pull"], snapshotRoute(cursorSecret)));
}
