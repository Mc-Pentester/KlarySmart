import { createHash, randomUUID } from "node:crypto";
import type { TenantTransaction } from "../auth/tenant-context.js";

export type EnrollmentSyncRow = {
  id: string;
  studentId: string;
  academicYearId: string;
  schoolClassId: string;
  status: string;
  syncVersion: number;
  deletedAt: Date | string | null;
  enrolledAt: Date | string;
  withdrawnAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

export type EnrollmentJournalOrigin = { deviceId?: string | null; idempotencyKey?: string; payloadHash?: string };

/** Journal an enrollment mutation in the same tenant transaction as the business change. */
export async function recordEnrollmentChange(
  tx: TenantTransaction,
  organizationId: string,
  enrollment: EnrollmentSyncRow,
  origin: EnrollmentJournalOrigin = {},
): Promise<void> {
  if (!Number.isSafeInteger(enrollment.syncVersion) || enrollment.syncVersion < 1 || !enrollment.id) {
    throw new Error("Métadonnées de réplication d’inscription invalides.");
  }
  const date = (value: Date | string | null) => value instanceof Date ? value.toISOString() : value;
  const payload = enrollment.deletedAt
    ? { tombstone: { id: enrollment.id, version: enrollment.syncVersion, deletedAt: date(enrollment.deletedAt) } }
    : { enrollment: {
        id: enrollment.id,
        studentId: enrollment.studentId,
        academicYearId: enrollment.academicYearId,
        schoolClassId: enrollment.schoolClassId,
        status: enrollment.status,
        syncVersion: enrollment.syncVersion,
        enrolledAt: date(enrollment.enrolledAt),
        withdrawnAt: date(enrollment.withdrawnAt),
        createdAt: date(enrollment.createdAt),
        updatedAt: date(enrollment.updatedAt),
      } };
  const payloadHash = origin.payloadHash ?? createHash("sha256")
    .update(JSON.stringify({ entityType: "student_enrollment", entityId: enrollment.id, changeVersion: enrollment.syncVersion, payload }))
    .digest("hex");
  const operationId = randomUUID();
  await tx.$executeRaw!`
    INSERT INTO public."SyncOperation" ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
    VALUES (${operationId}::uuid,${organizationId}::uuid,${origin.deviceId ?? null}::uuid,${origin.idempotencyKey ?? randomUUID()},${payloadHash},'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now(),now())
  `;
  await tx.$executeRaw!`
    INSERT INTO public."SyncChange" ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
    VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${operationId}::uuid,'student_enrollment',${enrollment.id},${enrollment.syncVersion}::integer,${JSON.stringify(payload)}::jsonb,now())
  `;
}
