import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { processSyncInboxBatch } from "../src/sync/worker.js";
import { studentIdentificationCode } from "../src/sync/student-code.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const enabled = process.env.SYNC_POSTGRES_INTEGRATION === "1";
const databaseUrl = process.env.DATABASE_URL;

test("real PostgreSQL worker applies create/update/delete atomically under runtime RLS", { skip: !enabled }, async () => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the PostgreSQL sync worker integration test.");
  const admin = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const organizationId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const deviceId = randomUUID();
  const roleId = randomUUID();
  const studentId = randomUUID();
  const rollbackStudentId = randomUUID();
  const studentPayload = { studentCode: studentIdentificationCode(studentId), firstName: "Marie", lastName: "Jean", dateOfBirth: null, campusId: null };
  const enqueue = async (operationKind: "CREATE" | "UPDATE" | "DELETE", baseVersion: number, sequence: number, payload: Record<string, unknown>, idempotencyKey = randomUUID(), aggregateId = studentId) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    await admin.$executeRaw`
      INSERT INTO public."SyncInboxOperation"
        ("id","organizationId","deviceId","idempotencyKey","aggregateType","aggregateId","sequence","baseVersion","operationKind","payloadHash","payload","status")
      VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${deviceId}::uuid,${idempotencyKey},
        'student',${aggregateId}::uuid,${sequence},${baseVersion},${operationKind},${payloadHash},${JSON.stringify(payload)}::jsonb,'PENDING'::"SyncOperationStatus")
    `;
    return idempotencyKey;
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>, options?: { maxWait?: number; timeout?: number; isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" }) => admin.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE klarysmart_runtime");
      return callback(transaction as unknown as TenantTransaction);
    }, options) as Promise<T>,
  };
  try {
    await admin.$executeRaw`INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES (${organizationId}::uuid,'Sync Worker Integration',${"sync-worker-"+organizationId},now())`;
    await admin.$executeRaw`INSERT INTO public."User" ("id","email","displayName") VALUES (${userId}::uuid,${"sync-worker-"+organizationId+"@example.invalid"},'Sync Worker Integration')`;
    await admin.$executeRaw`INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES (${membershipId}::uuid,${organizationId}::uuid,${userId}::uuid,'ACTIVE')`;
    await admin.$executeRaw`INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform") VALUES (${deviceId}::uuid,${organizationId}::uuid,${membershipId}::uuid,${"sync-worker-"+deviceId},'WEB')`;
    await admin.$executeRaw`INSERT INTO public."Role" ("id","organizationId","scopeOrganizationId","key","name") VALUES (${roleId}::uuid,${organizationId}::uuid,${organizationId}::uuid,'sync-worker-test','Sync Worker Test')`;
    const permissions = await admin.$queryRaw<Array<{ id: string; key: string }>>`SELECT "id","key" FROM public."Permission" WHERE "key" IN ('student.create','student.update','student.archive')`;
    assert.equal(permissions.length, 3, "student.create/update/archive permissions must be seeded");
    for (const permission of permissions) await admin.$executeRaw`INSERT INTO public."RolePermission" ("roleId","permissionId") VALUES (${roleId}::uuid,${permission.id}::uuid)`;
    await admin.$executeRaw`INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId","roleScopeOrganizationId") VALUES (${organizationId}::uuid,${membershipId}::uuid,${roleId}::uuid,${organizationId}::uuid)`;

    await admin.$executeRaw`INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName","syncVersion") VALUES (${rollbackStudentId}::uuid,${organizationId}::uuid,${studentIdentificationCode(rollbackStudentId)},'RollbackOriginal','Student',1)`;
    await enqueue("CREATE", 0, 1, studentPayload);
    assert.deepEqual(await processSyncInboxBatch(database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
    let student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.firstName, "Marie");
    assert.equal(student[0]?.syncVersion, 1);

    await enqueue("UPDATE", 1, 2, { ...studentPayload, firstName: "Marie-Claire" });
    assert.deepEqual(await processSyncInboxBatch(database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
    student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.firstName, "Marie-Claire");
    assert.equal(student[0]?.syncVersion, 2);

    const rollbackKey = await enqueue("UPDATE", 1, 2, { admissionNumber: "LEGACY-ROLLBACK-001", firstName: "Must Roll Back", lastName: "Student", dateOfBirth: null, campusId: null }, randomUUID(), rollbackStudentId);
    await admin.$executeRaw`INSERT INTO public."SyncOperation" ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","completedAt") VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${deviceId}::uuid,${rollbackKey},${"a".repeat(64)},'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now())`;
    await assert.rejects(() => processSyncInboxBatch(database, organizationId, 1));
    student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.firstName, "Marie-Claire");
    assert.equal(student[0]?.syncVersion, 2);
    const rollbackStudent = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number }>>`SELECT "firstName","syncVersion" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${rollbackStudentId}::uuid`;
    assert.equal(rollbackStudent[0]?.firstName, "RollbackOriginal", "domain mutation must roll back when journal insertion fails");
    assert.equal(rollbackStudent[0]?.syncVersion, 1);
    await admin.$executeRaw`UPDATE public."SyncInboxOperation" SET "status"='FAILED'::"SyncOperationStatus" WHERE "organizationId"=${organizationId}::uuid AND "idempotencyKey"=${rollbackKey}`;

    await enqueue("DELETE", 2, 3, {});
    assert.deepEqual(await processSyncInboxBatch(database, organizationId, 1), { processed: 1, applied: 1, failed: 0 });
    student = await admin.$queryRaw<Array<{ firstName: string; syncVersion: number; deletedAt: Date | null }>>`SELECT "firstName","syncVersion","deletedAt" FROM public."Student" WHERE "organizationId"=${organizationId}::uuid AND "id"=${studentId}::uuid`;
    assert.equal(student[0]?.syncVersion, 3);
    assert.ok(student[0]?.deletedAt);
    const changes = await admin.$queryRaw<Array<{ sequence: bigint; metadata: unknown }>>`SELECT "sequence","metadata" FROM public."SyncChange" WHERE "organizationId"=${organizationId}::uuid ORDER BY "sequence"`;
    assert.deepEqual(changes.map(change => String(change.sequence)), ["1", "2", "3"]);
    const tombstone = changes[2]?.metadata as { tombstone?: Record<string, unknown> };
    assert.ok(tombstone?.tombstone?.id === studentId);
    assert.equal("firstName" in (tombstone?.tombstone ?? {}), false);
    assert.equal("admissionNumber" in (tombstone?.tombstone ?? {}), false);
  } finally {
    await admin.$executeRaw`DELETE FROM public."MembershipRole" WHERE "organizationId"=${organizationId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."RolePermission" WHERE "roleId"=${roleId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."Role" WHERE "id"=${roleId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."Organization" WHERE "id"=${organizationId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."User" WHERE "id"=${userId}::uuid`;
    await admin.$disconnect();
  }
});
