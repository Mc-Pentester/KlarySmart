import type { TenantTransaction } from "../auth/tenant-context.js";

export type ReportCardSnapshot = {
  reportCard: {
    id: string;
    enrollmentId: string;
    academicYearId: string;
    period: string;
    status: "ISSUED" | "VOIDED";
    snapshot: unknown;
    issuedAt: string;
    voidedAt: string | null;
    voidReason: string | null;
    syncVersion: number;
  };
};

/** Loads immutable report-card snapshots only; callers must enforce report.academic.read. */
export async function loadReportCardSnapshot(
  tx: TenantTransaction,
  organizationId: string,
): Promise<ReportCardSnapshot[]> {
  const rows = await tx.$queryRaw<Array<{
    id: string; enrollmentId: string; academicYearId: string; period: string; status: string;
    snapshot: unknown; issuedAt: Date | string; voidedAt: Date | string | null;
    voidReason: string | null; syncVersion: number;
  }>>`
    SELECT "id","enrollmentId","academicYearId","period","status"::text AS "status",
      "snapshot","issuedAt","voidedAt","voidReason","syncVersion"
    FROM public."ReportCard"
    WHERE "organizationId"=${organizationId}::uuid
    ORDER BY "issuedAt" DESC,"id" ASC
    LIMIT 5001
  `;
  return rows.map(row => ({
    reportCard: {
      id: row.id,
      enrollmentId: row.enrollmentId,
      academicYearId: row.academicYearId,
      period: row.period,
      status: row.status as "ISSUED" | "VOIDED",
      snapshot: row.snapshot,
      issuedAt: row.issuedAt instanceof Date ? row.issuedAt.toISOString() : new Date(row.issuedAt).toISOString(),
      voidedAt: row.voidedAt === null ? null : row.voidedAt instanceof Date ? row.voidedAt.toISOString() : new Date(row.voidedAt).toISOString(),
      voidReason: row.voidReason,
      syncVersion: row.syncVersion,
    },
  }));
}
