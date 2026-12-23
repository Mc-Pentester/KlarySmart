import type { TenantTransaction } from "../auth/tenant-context.js";

export type AssessmentSnapshotAggregate = {
  assessment: {
    id: string; schoolClassId: string; academicYearId: string; subjectId: string;
    title: string; assessmentType: string; period: string; heldOn: string;
    maxPoints: string; coefficient: string; status: string; publishedAt: string | null;
    syncVersion: number; createdAt: string; updatedAt: string;
  };
  grades: Array<{ id: string; enrollmentId: string; points: string; comment: string | null; syncVersion: number; updatedAt: string }>;
};

/** Returns only assessment data and enrollment IDs; never student names or codes. */
export async function loadAssessmentSnapshot(tx: TenantTransaction, organizationId: string): Promise<AssessmentSnapshotAggregate[]> {
  const rows = await tx.$queryRaw<Array<{ aggregate: AssessmentSnapshotAggregate }>>`
    SELECT jsonb_build_object(
      'assessment', jsonb_build_object(
        'id', a."id", 'schoolClassId', a."schoolClassId", 'academicYearId', a."academicYearId",
        'subjectId', a."subjectId", 'title', a."title", 'assessmentType', a."assessmentType",
        'period', a."period", 'heldOn', a."heldOn"::text, 'maxPoints', a."maxPoints"::text,
        'coefficient', a."coefficient"::text, 'status', a."status"::text,
        'publishedAt', a."publishedAt", 'syncVersion', a."syncVersion",
        'createdAt', a."createdAt", 'updatedAt', a."updatedAt"
      ),
      'grades', COALESCE(jsonb_agg(jsonb_build_object(
        'id', g."id", 'enrollmentId', g."enrollmentId", 'points', g."points"::text,
        'comment', g."comment", 'syncVersion', g."syncVersion", 'updatedAt', g."updatedAt"
      ) ORDER BY g."enrollmentId") FILTER (WHERE g."id" IS NOT NULL), '[]'::jsonb)
    ) AS "aggregate"
    FROM public."Assessment" a
    LEFT JOIN public."Grade" g ON g."organizationId" = a."organizationId" AND g."assessmentId" = a."id"
    WHERE a."organizationId" = ${organizationId}::uuid
    GROUP BY a."id"
    ORDER BY a."updatedAt" DESC, a."id" ASC
    LIMIT 5001
  `;
  return rows.map(row => row.aggregate);
}
