import { randomUUID } from "node:crypto";
import type { TenantTransaction } from "../auth/tenant-context.js";
import { recordAssessmentChange } from "./assessment-journal.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AssessmentInboxOperation {
  id: string; organizationId: string; aggregateId: string; actorUserId: string | null;
  operationKind: "CREATE" | "UPDATE" | "DELETE"; sequence: number; baseVersion: number; payload: unknown;
}

type GradeInput = { enrollmentId: string; points: number; comment: string | null };

function parseGrades(value: unknown): GradeInput[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).join(",") !== "grades" || !Array.isArray(body.grades) ||
      body.grades.length < 1 || body.grades.length > 500) return null;
  const seen = new Set<string>();
  const rows: GradeInput[] = [];
  for (const item of body.grades) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some(key => !["enrollmentId", "points", "comment"].includes(key)) ||
        typeof row.enrollmentId !== "string" || !UUID.test(row.enrollmentId) ||
        typeof row.points !== "number" || !Number.isFinite(row.points) || row.points < 0 || row.points > 10000 ||
        (row.comment !== undefined && row.comment !== null && (typeof row.comment !== "string" || row.comment.length > 500)) ||
        seen.has(row.enrollmentId)) return null;
    seen.add(row.enrollmentId);
    rows.push({ enrollmentId: row.enrollmentId, points: row.points,
      comment: typeof row.comment === "string" && row.comment.trim() ? row.comment.trim() : null });
  }
  return rows;
}

/** Creates a draft assessment from a validated offline inbox operation. */
export async function applyAssessmentCreateOperation(
  tx: TenantTransaction,
  operation: AssessmentInboxOperation,
): Promise<string | null> {
  if (operation.operationKind !== "CREATE" || operation.baseVersion !== 0 || operation.sequence !== 1 ||
      !UUID.test(operation.aggregateId) || !operation.actorUserId || !UUID.test(operation.actorUserId)) return "ASSESSMENT_CREATE_VERSION_INVALID";
  if (!operation.payload || typeof operation.payload !== "object" || Array.isArray(operation.payload)) return "INVALID_ASSESSMENT_CREATE_PAYLOAD";
  const body = operation.payload as Record<string, unknown>;
  const allowed = ["academicYearId", "assessmentType", "classId", "coefficient", "heldOn", "maxPoints", "period", "subjectId", "title"];
  if (Object.keys(body).sort().join(",") !== [...allowed].sort().join(",") ||
      typeof body.classId !== "string" || !UUID.test(body.classId) ||
      typeof body.academicYearId !== "string" || !UUID.test(body.academicYearId) ||
      typeof body.subjectId !== "string" || !UUID.test(body.subjectId) ||
      typeof body.title !== "string" || typeof body.assessmentType !== "string" ||
      typeof body.period !== "string" || typeof body.heldOn !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(body.heldOn) ||
      Number.isNaN(Date.parse(body.heldOn)) ||
      new Date(body.heldOn + "T00:00:00.000Z").toISOString().slice(0, 10) !== body.heldOn) {
    return "INVALID_ASSESSMENT_CREATE_PAYLOAD";
  }
  const title = body.title.trim(), assessmentType = body.assessmentType.trim(), period = body.period.trim();
  const maxPoints = Number(body.maxPoints), coefficient = Number(body.coefficient);
  if (title.length < 2 || title.length > 160 || assessmentType.length < 1 || assessmentType.length > 40 ||
      period.length < 1 || period.length > 40 || !Number.isFinite(maxPoints) || maxPoints <= 0 || maxPoints > 10000 ||
      !Number.isFinite(coefficient) || coefficient <= 0 || coefficient > 100) return "INVALID_ASSESSMENT_CREATE_PAYLOAD";

  const classes = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT cl."id" FROM public."SchoolClass" cl
    INNER JOIN public."AcademicYear" ay ON ay."organizationId" = cl."organizationId" AND ay."id" = cl."academicYearId"
    WHERE cl."organizationId" = ${operation.organizationId}::uuid AND cl."id" = ${body.classId}::uuid
      AND cl."academicYearId" = ${body.academicYearId}::uuid AND cl."deletedAt" IS NULL
      AND ay."status" = 'ACTIVE'::"AcademicYearStatus"
    FOR SHARE OF cl, ay
  `;
  if (classes.length !== 1) return "ASSESSMENT_CLASS_OR_YEAR_NOT_ACTIVE";
  const subjects = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT cs."subjectId" AS "id" FROM public."ClassSubject" cs
    INNER JOIN public."Subject" s ON s."organizationId" = cs."organizationId" AND s."id" = cs."subjectId"
    WHERE cs."organizationId" = ${operation.organizationId}::uuid AND cs."schoolClassId" = ${body.classId}::uuid
      AND cs."academicYearId" = ${body.academicYearId}::uuid AND cs."subjectId" = ${body.subjectId}::uuid
      AND cs."deletedAt" IS NULL AND s."deletedAt" IS NULL
    FOR SHARE OF cs, s
  `;
  if (subjects.length !== 1) return "ASSESSMENT_SUBJECT_NOT_ASSIGNED";

  const existing = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."Assessment"
    WHERE "organizationId" = ${operation.organizationId}::uuid AND "id" = ${operation.aggregateId}::uuid
    FOR UPDATE
  `;
  if (existing.length) return "ASSESSMENT_ALREADY_EXISTS";

  const inserted = await tx.$queryRaw<Array<{ syncVersion: number }>>`
    INSERT INTO public."Assessment"
      ("id","organizationId","schoolClassId","academicYearId","subjectId","title","assessmentType","period",
       "heldOn","maxPoints","coefficient","createdByUserId")
    VALUES (${operation.aggregateId}::uuid,${operation.organizationId}::uuid,${body.classId}::uuid,
      ${body.academicYearId}::uuid,${body.subjectId}::uuid,${title},${assessmentType},${period},
      ${body.heldOn}::date,${maxPoints},${coefficient},${operation.actorUserId}::uuid)
    RETURNING "syncVersion"
  `;
  if (inserted.length !== 1 || inserted[0].syncVersion !== 1) return "ASSESSMENT_CREATE_FAILED";
  await recordAssessmentChange(tx, operation.organizationId, operation.aggregateId, 1);
  return null;
}

/** Applies a complete draft-grade aggregate using compare-and-swap and a locked active roster. */
export async function applyAssessmentGradeOperation(
  tx: TenantTransaction,
  operation: AssessmentInboxOperation,
): Promise<string | null> {
  if (operation.operationKind !== "UPDATE" || operation.baseVersion < 1 ||
      operation.sequence !== operation.baseVersion + 1) return "ASSESSMENT_OPERATION_KIND_OR_VERSION_INVALID";
  const grades = parseGrades(operation.payload);
  if (!grades) return "INVALID_ASSESSMENT_GRADE_PAYLOAD";

  const assessments = await tx.$queryRaw<Array<{ schoolClassId: string; academicYearId: string; maxPoints: number; status: string; syncVersion: number }>>`
    SELECT "schoolClassId","academicYearId","maxPoints"::float8 AS "maxPoints",
      "status"::text AS "status","syncVersion"
    FROM public."Assessment"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "id" = ${operation.aggregateId}::uuid
    FOR UPDATE
  `;
  if (assessments.length !== 1) return "ASSESSMENT_NOT_FOUND";
  const assessment = assessments[0];
  if (assessment.status !== "DRAFT") return "ASSESSMENT_ALREADY_PUBLISHED";
  if (assessment.syncVersion !== operation.baseVersion) return "ASSESSMENT_VERSION_CONFLICT";
  if (grades.some(row => row.points > assessment.maxPoints)) return "GRADE_EXCEEDS_MAX_POINTS";

  const roster = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."StudentEnrollment"
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "schoolClassId" = ${assessment.schoolClassId}::uuid
      AND "academicYearId" = ${assessment.academicYearId}::uuid
      AND "status" = 'ACTIVE'::"EnrollmentStatus" AND "deletedAt" IS NULL
    ORDER BY "id" FOR SHARE
  `;
  const expected = roster.map(row => row.id).sort();
  const submitted = grades.map(row => row.enrollmentId).sort();
  if (expected.length !== submitted.length || expected.some((id, index) => id !== submitted[index])) {
    return "ASSESSMENT_ROSTER_MISMATCH";
  }

  const nextVersion = operation.baseVersion + 1;
  const updated = await tx.$queryRaw<Array<{ syncVersion: number }>>`
    UPDATE public."Assessment"
    SET "syncVersion" = ${nextVersion}, "updatedAt" = now()
    WHERE "organizationId" = ${operation.organizationId}::uuid
      AND "id" = ${operation.aggregateId}::uuid
      AND "status" = 'DRAFT'::"AssessmentStatus"
      AND "syncVersion" = ${operation.baseVersion}
    RETURNING "syncVersion"
  `;
  if (updated.length !== 1) return "ASSESSMENT_VERSION_CONFLICT";

  for (const grade of grades) {
    await tx.$queryRaw`
      INSERT INTO public."Grade"
        ("id","organizationId","assessmentId","enrollmentId","schoolClassId","academicYearId",
         "points","comment","recordedByUserId","syncVersion")
      VALUES (${randomUUID()}::uuid,${operation.organizationId}::uuid,${operation.aggregateId}::uuid,
        ${grade.enrollmentId}::uuid,${assessment.schoolClassId}::uuid,${assessment.academicYearId}::uuid,
        ${grade.points},${grade.comment},${operation.actorUserId}::uuid,${nextVersion})
      ON CONFLICT ("organizationId","assessmentId","enrollmentId")
      DO UPDATE SET "points" = EXCLUDED."points","comment" = EXCLUDED."comment",
        "syncVersion" = EXCLUDED."syncVersion","updatedByUserId" = ${operation.actorUserId}::uuid,
        "updatedAt" = now()
    `;
  }
  await recordAssessmentChange(tx, operation.organizationId, operation.aggregateId, nextVersion);
  return null;
}
