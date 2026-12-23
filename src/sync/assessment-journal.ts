import { createHash, randomUUID } from "node:crypto";
import type { TenantTransaction } from "../auth/tenant-context.js";

type AssessmentRow = {
  id: string; schoolClassId: string; academicYearId: string; subjectId: string;
  title: string; assessmentType: string; period: string; heldOn: Date | string;
  maxPoints: string; coefficient: string; status: string; publishedAt: Date | string | null;
  syncVersion: number; createdAt: Date | string; updatedAt: Date | string;
};
type GradeRow = {
  id: string; enrollmentId: string; points: string; comment: string | null;
  syncVersion: number; updatedAt: Date | string;
};
const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** Journal the complete assessment aggregate in the same tenant transaction as its mutation.
 * The aggregate deliberately contains enrollment IDs and marks only, never student names or codes.
 */
export async function recordAssessmentChange(
  tx: TenantTransaction,
  organizationId: string,
  assessmentId: string,
  changeVersion: number,
): Promise<void> {
  if (!Number.isSafeInteger(changeVersion) || changeVersion < 1) {
    throw new Error("Version de réplication de l’évaluation invalide.");
  }
  const assessments = await tx.$queryRaw<AssessmentRow[]>`
    SELECT "id","schoolClassId","academicYearId","subjectId","title","assessmentType","period",
      "heldOn","maxPoints"::text AS "maxPoints","coefficient"::text AS "coefficient",
      "status"::text AS "status","publishedAt","syncVersion","createdAt","updatedAt"
    FROM public."Assessment"
    WHERE "organizationId"=${organizationId}::uuid AND "id"=${assessmentId}::uuid
  `;
  if (assessments.length !== 1 || assessments[0].syncVersion !== changeVersion) {
    throw new Error("L’évaluation a changé pendant la préparation de sa réplication.");
  }
  const grades = await tx.$queryRaw<GradeRow[]>`
    SELECT "id","enrollmentId","points"::text AS "points","comment","syncVersion","updatedAt"
    FROM public."Grade"
    WHERE "organizationId"=${organizationId}::uuid AND "assessmentId"=${assessmentId}::uuid
    ORDER BY "enrollmentId"
  `;
  const assessment = assessments[0];
  const payload = {
    assessment: {
      id: assessment.id, schoolClassId: assessment.schoolClassId,
      academicYearId: assessment.academicYearId, subjectId: assessment.subjectId,
      title: assessment.title, assessmentType: assessment.assessmentType, period: assessment.period,
      heldOn: iso(assessment.heldOn), maxPoints: assessment.maxPoints, coefficient: assessment.coefficient,
      status: assessment.status, publishedAt: iso(assessment.publishedAt),
      syncVersion: assessment.syncVersion, createdAt: iso(assessment.createdAt), updatedAt: iso(assessment.updatedAt),
    },
    grades: grades.map((grade) => ({
      id: grade.id, enrollmentId: grade.enrollmentId, points: grade.points,
      comment: grade.comment, syncVersion: grade.syncVersion, updatedAt: iso(grade.updatedAt),
    })),
  };
  const operationId = randomUUID();
  const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  await tx.$executeRaw!`
    INSERT INTO public."SyncOperation"
      ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
    VALUES (${operationId}::uuid,${organizationId}::uuid,NULL,${randomUUID()},${payloadHash},
      'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now(),now())
  `;
  await tx.$executeRaw!`
    INSERT INTO public."SyncChange"
      ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
    VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${operationId}::uuid,
      'assessment',${assessmentId}::uuid,${changeVersion}::integer,${JSON.stringify(payload)}::jsonb,now())
  `;
}
