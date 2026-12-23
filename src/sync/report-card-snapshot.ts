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

export type ReportCardSnapshotPage = {
  cards: ReportCardSnapshot[];
  hasMore: boolean;
  next: { issuedAt: string; id: string } | null;
};

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Reads a bounded keyset page. Ordering is stable: issuedAt DESC, id ASC.
 * The caller pins the journal high-water mark on page one and carries it in
 * the authenticated page cursor for all subsequent requests.
 */
export async function loadReportCardSnapshot(
  tx: TenantTransaction,
  organizationId: string,
  after: { issuedAt: string; id: string } | null = null,
  pageSize = 200,
): Promise<ReportCardSnapshotPage> {
  const rows = await tx.$queryRaw<Array<{
    id: string; enrollmentId: string; academicYearId: string; period: string; status: string;
    snapshot: unknown; issuedAt: Date | string; issuedAtCursor: string; voidedAt: Date | string | null;
    voidReason: string | null; syncVersion: number;
  }>>`
    SELECT "id","enrollmentId","academicYearId","period","status"::text AS "status",
      "snapshot","issuedAt","issuedAt"::text AS "issuedAtCursor","voidedAt","voidReason","syncVersion"
    FROM public."ReportCard"
    WHERE "organizationId"=${organizationId}::uuid
      AND (${after?.issuedAt ?? null}::timestamptz IS NULL
        OR "issuedAt" < ${after?.issuedAt ?? null}::timestamptz
        OR ("issuedAt" = ${after?.issuedAt ?? null}::timestamptz AND "id" > ${after?.id ?? null}::uuid))
    ORDER BY "issuedAt" DESC,"id" ASC
    LIMIT ${pageSize + 1}
  `;
  const hasMore = rows.length > pageSize;
  const page = rows.slice(0, pageSize);
  const cards = page.map(row => ({
    reportCard: {
      id: row.id,
      enrollmentId: row.enrollmentId,
      academicYearId: row.academicYearId,
      period: row.period,
      status: row.status as "ISSUED" | "VOIDED",
      snapshot: row.snapshot,
      issuedAt: toIso(row.issuedAt),
      voidedAt: row.voidedAt === null ? null : toIso(row.voidedAt),
      voidReason: row.voidReason,
      syncVersion: row.syncVersion,
    },
  }));
  const last = page[page.length - 1];
  return {
    cards,
    hasMore,
    next: hasMore && last ? { issuedAt: last.issuedAtCursor, id: last.id } : null,
  };
}
