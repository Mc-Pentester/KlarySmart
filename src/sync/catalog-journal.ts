import { createHash, randomUUID } from "node:crypto";
import type { TenantTransaction } from "../auth/tenant-context.js";

/** Append a server-authored catalog change inside the same tenant transaction as its mutation. */
export async function recordCatalogChange(
  tx: TenantTransaction,
  organizationId: string,
  entityType: "school_class" | "subject" | "class_subject",
  entityId: string,
  changeVersion: number,
  data: Record<string, unknown>,
): Promise<void> {
  if (!Number.isSafeInteger(changeVersion) || changeVersion < 1 || !entityId) {
    throw new Error("Métadonnées de réplication du catalogue invalides.");
  }
  const operationId = randomUUID();
  const payloadKey = entityType === "school_class" ? "schoolClass" : entityType === "class_subject" ? "classSubject" : "subject";
  const deletedAt = data.deletedAt;
  const payload = deletedAt !== null && deletedAt !== undefined
    ? { tombstone: { id: entityId, version: changeVersion, deletedAt: deletedAt instanceof Date ? deletedAt.toISOString() : String(deletedAt) } }
    : { [payloadKey]: data };
  const payloadHash = createHash("sha256").update(JSON.stringify({ entityType, entityId, changeVersion, payload })).digest("hex");
  await tx.$executeRaw!`
    INSERT INTO public."SyncOperation" ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
    VALUES (${operationId}::uuid,${organizationId}::uuid,NULL,${randomUUID()},${payloadHash},'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now(),now())
  `;
  await tx.$executeRaw!`
    INSERT INTO public."SyncChange" ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
    VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${operationId}::uuid,${entityType},${entityId},${changeVersion}::integer,${JSON.stringify(payload)}::jsonb,now())
  `;
}
