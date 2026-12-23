import { createHash, randomUUID } from "node:crypto";
import type { TenantTransaction } from "../auth/tenant-context.js";

type ReportCardRow = {
  id: string;
  enrollmentId: string;
  academicYearId: string;
  period: string;
  status: string;
  snapshot: unknown;
  issuedAt: Date | string;
  voidedAt: Date | string | null;
  voidReason: string | null;
  syncVersion: number;
};

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** Journal a report-card snapshot in the same transaction as issuance or later status changes. */
export async function recordReportCardChange(
  tx: TenantTransaction,
  organizationId: string,
  reportCardId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<ReportCardRow[]>`
    SELECT "id","enrollmentId","academicYearId","period","status"::text AS "status",
      "snapshot","issuedAt","voidedAt","voidReason","syncVersion"
    FROM public."ReportCard"
    WHERE "organizationId"=${organizationId}::uuid AND "id"=${reportCardId}::uuid
  `;
  if (rows.length !== 1 || rows[0].syncVersion < 1) {
    throw new Error("Le bulletin est introuvable ou sa version de réplication est invalide.");
  }
  const row = rows[0];
  const payload = {
    reportCard: {
      id: row.id,
      enrollmentId: row.enrollmentId,
      academicYearId: row.academicYearId,
      period: row.period,
      status: row.status,
      snapshot: row.snapshot,
      issuedAt: iso(row.issuedAt),
      voidedAt: iso(row.voidedAt),
      voidReason: row.voidReason,
      syncVersion: row.syncVersion,
    },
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
      'report_card',${reportCardId}::uuid,${row.syncVersion}::integer,${JSON.stringify(payload)}::jsonb,now())
  `;
}
