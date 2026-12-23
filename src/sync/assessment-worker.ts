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
