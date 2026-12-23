import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createClassRouteHandlers } from "../src/school/classes.js";
import { createSyncPullHandler, createSyncSnapshotHandler } from "../src/sync/pull.js";
import { processSyncInboxBatch } from "../src/sync/worker.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { AuthHttpService } from "../src/auth/http.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const enabled = process.env.ENROLLMENT_SYNC_POSTGRES_INTEGRATION === "1";
const databaseUrl = process.env.DATABASE_URL;
const origin = "https://school.example.test";
const tokenA = "enroll-A-abcdefghijklmnopqrstuvwxyz0123456789ab";
const tokenDenied = "enroll-D-abcdefghijklmnopqrstuvwxyz0123456789ab";
const cursorSecret = "enrollment-sync-postgres-integration-secret-32-bytes";

test("enrollment journal, snapshot, Pull cursor and permission barrier work against PostgreSQL", { skip: !enabled }, async () => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for enrollment sync PostgreSQL integration.");

  const admin = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const organizationId = randomUUID();
  const userA = randomUUID(), userDenied = randomUUID();
  const membershipA = randomUUID(), membershipDenied = randomUUID();
  const roleA = randomUUID(), roleDenied = randomUUID();
  const yearId = randomUUID(), classId = randomUUID(), studentId = randomUUID();
  const deviceA = randomUUID(), deviceA2 = randomUUID(), deviceDenied = randomUUID();
  const enrollmentPermissions = ["sync.pull", "student.read", "class.read", "academic_year.read", "enrollment.read", "enrollment.create", "enrollment.withdraw"];
  const deniedPermissions = ["sync.pull", "student.read", "class.read", "academic_year.read"];
  const principal = (userId: string, membershipId: string): AuthPrincipal => ({
    userId, organizationId, membershipId, sessionId: randomUUID(),
  });
  const principals = new Map([
    [tokenA, principal(userA, membershipA)],
    [tokenDenied, principal(userDenied, membershipDenied)],
  ]);
  const auth: Pick<AuthHttpService, "authenticate"> = {
    async authenticate(token) { return principals.get(token) ?? null; },
  };
  const databaseErrors: Array<{ name: string; code?: string; meta?: unknown; message: string }> = [];
  const database: TenantDatabase = {
    $transaction: async <T>(
      callback: (transaction: TenantTransaction) => Promise<T>,
      options?: { maxWait?: number; timeout?: number; isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" },
    ) => admin.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE klarysmart_runtime");
      const capture = (error: unknown) => {
        const value = error as { name?: unknown; code?: unknown; meta?: unknown; message?: unknown };
        databaseErrors.push({
          name: typeof value?.name === "string" ? value.name : "UnknownError",
          ...(typeof value?.code === "string" ? { code: value.code } : {}),
          ...(value?.meta === undefined ? {} : { meta: value.meta }),
          message: typeof value?.message === "string" ? value.message : String(error),
        });
      };
      const wrapped: TenantTransaction = {
        $queryRaw: async <R>(query: TemplateStringsArray, ...values: unknown[]): Promise<R> => {
          try { return await transaction.$queryRaw<R>(query, ...values); }
          catch (error) { capture(error); throw error; }
        },
        $executeRaw: async (query: TemplateStringsArray, ...values: unknown[]): Promise<number> => {
          try { return await transaction.$executeRaw(query, ...values); }
          catch (error) { capture(error); throw error; }
        },
      };
      return callback(wrapped);
    }, options) as Promise<T>,
  };
  const classes = createClassRouteHandlers(auth, database);
  const pull = createSyncPullHandler(auth, database, cursorSecret);
  const snapshot = createSyncSnapshotHandler(auth, database, cursorSecret);
  const request = (token: string, method: string, path: string, body?: unknown) => new Request(origin + path, {
    method,
    headers: {
      Cookie: `__Host-klarysmart_session=${token}`,
      ...(method === "GET" ? {} : { Origin: origin }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  try {
    await admin.$executeRaw`INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
      (${organizationId}::uuid,'Enrollment Sync Integration',${"enrollment-sync-" + organizationId},now())`;
    await admin.$executeRaw`INSERT INTO public."User" ("id","email","displayName") VALUES
      (${userA}::uuid,${"enrollment-a-" + userA + "@example.invalid"},'Enrollment Sync A'),
      (${userDenied}::uuid,${"enrollment-denied-" + userDenied + "@example.invalid"},'Enrollment Sync Denied')`;
    await admin.$executeRaw`INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
      (${membershipA}::uuid,${organizationId}::uuid,${userA}::uuid,'ACTIVE'),
      (${membershipDenied}::uuid,${organizationId}::uuid,${userDenied}::uuid,'ACTIVE')`;
    await admin.$executeRaw`INSERT INTO public."Role" ("id","organizationId","scopeOrganizationId","key","name") VALUES
      (${roleA}::uuid,${organizationId}::uuid,${organizationId}::uuid,'enrollment-sync-admin','Enrollment Sync Admin'),
      (${roleDenied}::uuid,${organizationId}::uuid,${organizationId}::uuid,'enrollment-sync-reader','Enrollment Sync Reader')`;
    const permissions = await admin.$queryRaw<Array<{ id: string; key: string }>>`
      SELECT "id","key" FROM public."Permission"
      WHERE "key" = ANY(${[...new Set([...enrollmentPermissions, ...deniedPermissions])]}::text[])
    `;
    const permissionKeys = new Set(permissions.map(row => row.key));
    assert.deepEqual(permissionKeys, new Set([...new Set([...enrollmentPermissions, ...deniedPermissions])]),
      "all enrollment replication permissions must exist in the permission catalogue");
    for (const permission of permissions) {
      if (enrollmentPermissions.includes(permission.key)) {
        await admin.$executeRaw`INSERT INTO public."RolePermission" ("roleId","permissionId") VALUES (${roleA}::uuid,${permission.id}::uuid)`;
      }
      if (deniedPermissions.includes(permission.key)) {
        await admin.$executeRaw`INSERT INTO public."RolePermission" ("roleId","permissionId") VALUES (${roleDenied}::uuid,${permission.id}::uuid)`;
      }
    }
    await admin.$executeRaw`INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId","roleScopeOrganizationId") VALUES
      (${organizationId}::uuid,${membershipA}::uuid,${roleA}::uuid,${organizationId}::uuid),
      (${organizationId}::uuid,${membershipDenied}::uuid,${roleDenied}::uuid,${organizationId}::uuid)`;
    await admin.$executeRaw`INSERT INTO public."AcademicYear" ("id","organizationId","name","startsOn","endsOn","status") VALUES
      (${yearId}::uuid,${organizationId}::uuid,'2026-2027',DATE '2026-08-01',DATE '2027-06-30','ACTIVE')`;
    await admin.$executeRaw`INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","name","code","gradeLevel") VALUES
      (${classId}::uuid,${organizationId}::uuid,${yearId}::uuid,'Enrollment Sync Class','ENR-SYNC','1')`;
    await admin.$executeRaw`INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName") VALUES
      (${studentId}::uuid,${organizationId}::uuid,'KLS-ABCDEFGH','Marie','Jean')`;
    await admin.$executeRaw`INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform") VALUES
      (${deviceA}::uuid,${organizationId}::uuid,${membershipA}::uuid,${"device-a-" + deviceA},'WEB'),
      (${deviceA2}::uuid,${organizationId}::uuid,${membershipA}::uuid,${"device-a2-" + deviceA2},'WEB'),
      (${deviceDenied}::uuid,${organizationId}::uuid,${membershipDenied}::uuid,${"device-denied-" + deviceDenied},'WEB')`;

    // Regression: two distinct students concurrently compete for one seat.
    const raceClassId = randomUUID();
    const raceStudentIds = [randomUUID(), randomUUID()];
    await admin.$executeRaw`INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","name","code","gradeLevel","capacity") VALUES
      (${raceClassId}::uuid,${organizationId}::uuid,${yearId}::uuid,'Capacity Race','ENR-RACE','1',1)`;
    for (let index = 0; index < raceStudentIds.length; index++) {
      const raceStudentId = raceStudentIds[index];
      await admin.$executeRaw`INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName") VALUES
        (${raceStudentId}::uuid,${organizationId}::uuid,${"KLS-" + raceStudentId.replace(/-/g,"").slice(0,8).toUpperCase()},${"Race" + index},'Student')`;
    }
    const raceResponses = await Promise.all(raceStudentIds.map(raceStudentId =>
      classes.enrollmentCreate(request(tokenA, "POST", "/api/school/enrollments", {
        studentId: raceStudentId, schoolClassId: raceClassId,
      })),
    ));
    const raceResponseDetails = await Promise.all(raceResponses.map(async response => ({
      status: response.status,
      body: await response.clone().text(),
    })));
    assert.deepEqual(
      raceResponseDetails.map(response => response.status).sort(),
      [201, 409],
      `capacity race must produce one success and one conflict: ${JSON.stringify(raceResponseDetails)}`,
    );
    const raceRows = await admin.$queryRaw<Array<{
      id: string; studentId: string; schoolClassId: string; status: string; deletedAt: Date | null;
    }>>`
      SELECT "id","studentId","schoolClassId","status"::text AS "status","deletedAt"
      FROM public."StudentEnrollment"
      WHERE "organizationId"=${organizationId}::uuid AND "schoolClassId"=${raceClassId}::uuid
      ORDER BY "createdAt","id"
    `;
    const raceCount = await admin.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS "count" FROM public."StudentEnrollment"
      WHERE "organizationId"=${organizationId}::uuid AND "schoolClassId"=${raceClassId}::uuid
        AND "status"='ACTIVE' AND "deletedAt" IS NULL
    `;
    assert.equal(
      raceCount[0]?.count,
      1,
      `capacity-one class must have exactly one active enrollment; rows=${JSON.stringify(raceRows)}; responses=${JSON.stringify(raceResponseDetails)}`,
    );

    const created = await classes.enrollmentCreate(request(tokenA, "POST", "/api/school/enrollments", {
      studentId, schoolClassId: classId,
    }));
    assert.equal(created.status, 201, JSON.stringify(databaseErrors.at(-1) ?? null));
    const createdBody = await created.json() as { enrollment: { id: string; syncVersion: number } };
    assert.equal(createdBody.enrollment.syncVersion, 1);
    const enrollmentId = createdBody.enrollment.id;

    const initial = await snapshot(request(tokenA, "POST", "/api/school/sync/snapshot", { deviceId: deviceA }));
    assert.equal(initial.status, 200);
    const initialBody = await initial.json() as { enrollments: Array<{ id: string; status: string }>; enrollmentsComplete: boolean; cursor: string };
    assert.equal(initialBody.enrollmentsComplete, true);
    assert.ok(
      initialBody.enrollments.some(enrollment => enrollment.id === enrollmentId && enrollment.status === "ACTIVE"),
      `initial snapshot must include the newly created enrollment; enrollments=${JSON.stringify(initialBody.enrollments)}`,
    );

    const secondDeviceSnapshot = await snapshot(request(tokenA, "POST", "/api/school/sync/snapshot", { deviceId: deviceA2 }));
    assert.equal(secondDeviceSnapshot.status, 200);
    const secondDeviceBody = await secondDeviceSnapshot.json() as { enrollments: Array<{ id: string; status: string }>; enrollmentsComplete: boolean; cursor: string };
    assert.equal(secondDeviceBody.enrollmentsComplete, true);
    assert.ok(
      secondDeviceBody.enrollments.some(enrollment => enrollment.id === enrollmentId && enrollment.status === "ACTIVE"),
      `second-device snapshot must include the newly created enrollment; enrollments=${JSON.stringify(secondDeviceBody.enrollments)}`,
    );

    const deniedSnapshot = await snapshot(request(tokenDenied, "POST", "/api/school/sync/snapshot", { deviceId: deviceDenied }));
    assert.equal(deniedSnapshot.status, 200);
    const deniedBody = await deniedSnapshot.json() as { enrollments: unknown[]; enrollmentsComplete: boolean; cursor: string };
    assert.deepEqual(deniedBody.enrollments, []);
    assert.equal(deniedBody.enrollmentsComplete, false);

    const withdrawn = await classes.enrollmentWithdraw(request(tokenA, "PATCH", `/api/school/enrollments/${enrollmentId}`, { status: "WITHDRAWN" }));
    assert.equal(withdrawn.status, 200);
    const withdrawnBody = await withdrawn.json() as { enrollment: { status: string; syncVersion: number } };
    assert.equal(withdrawnBody.enrollment.status, "WITHDRAWN");
    assert.equal(withdrawnBody.enrollment.syncVersion, 2);

    const journal = await admin.$queryRaw<Array<{ sequence: bigint; changeVersion: number; metadata: unknown }>>`
      SELECT "sequence","changeVersion","metadata" FROM public."SyncChange"
      WHERE "organizationId"=${organizationId}::uuid AND "entityType"='student_enrollment' AND "entityId"=${enrollmentId}
      ORDER BY "sequence" ASC
    `;
    assert.equal(journal.length, 2);
    assert.ok(journal[0].sequence > 0n);
    assert.ok(journal[1].sequence > journal[0].sequence);
    assert.deepEqual(journal.map(row => row.changeVersion), [1, 2]);

    const allowedPull = await pull(request(tokenA, "POST", "/api/school/sync/pull", {
      deviceId: deviceA, cursor: initialBody.cursor, limit: 50,
    }));
    assert.equal(allowedPull.status, 200);
    const allowedBody = await allowedPull.json() as { changes: Array<{ entityType: string; entityId: string; changeVersion: number; data: { enrollment?: { status: string } } }>; enrollmentsReadable: boolean };
    assert.equal(allowedBody.enrollmentsReadable, true);
    assert.equal(allowedBody.changes.length, 1);
    assert.equal(allowedBody.changes[0].entityType, "student_enrollment");
    assert.equal(allowedBody.changes[0].entityId, enrollmentId);
    assert.equal(allowedBody.changes[0].changeVersion, 2);
    assert.equal(allowedBody.changes[0].data.enrollment?.status, "WITHDRAWN");

    const secondDevicePull = await pull(request(tokenA, "POST", "/api/school/sync/pull", {
      deviceId: deviceA2, cursor: secondDeviceBody.cursor, limit: 50,
    }));
    assert.equal(secondDevicePull.status, 200);
    const secondDevicePullBody = await secondDevicePull.json() as { changes: Array<{ entityType: string; entityId: string; changeVersion: number }>; enrollmentsReadable: boolean };
    assert.equal(secondDevicePullBody.enrollmentsReadable, true);
    assert.equal(secondDevicePullBody.changes.length, 1);
    assert.equal(secondDevicePullBody.changes[0].entityId, enrollmentId);
    assert.equal(secondDevicePullBody.changes[0].changeVersion, 2);

    const deniedPull = await pull(request(tokenDenied, "POST", "/api/school/sync/pull", {
      deviceId: deviceDenied, cursor: deniedBody.cursor, limit: 50,
    }));
    assert.equal(deniedPull.status, 200);
    const deniedPullBody = await deniedPull.json() as { changes: Array<{ entityType: string }>; enrollmentsReadable: boolean };
    assert.equal(deniedPullBody.enrollmentsReadable, false);
    assert.deepEqual(deniedPullBody.changes, []);

    const offlineEnrollmentId = randomUUID();
    const offlinePayload = { studentId, schoolClassId: classId };
    const offlineIdempotencyKey = randomUUID();
    const offlinePayloadHash = createHash("sha256").update(JSON.stringify(offlinePayload)).digest("hex");
    const offlineWithdrawalPayload = { status: "WITHDRAWN" };
    const offlineWithdrawalKey = randomUUID();
    const offlineWithdrawalHash = createHash("sha256").update(JSON.stringify(offlineWithdrawalPayload)).digest("hex");
    await admin.$executeRaw`
      INSERT INTO public."SyncInboxOperation"
        ("id","organizationId","deviceId","idempotencyKey","aggregateType","aggregateId","sequence","baseVersion","operationKind","payloadHash","payload","status")
      VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${deviceA}::uuid,${offlineIdempotencyKey},
        'student_enrollment',${offlineEnrollmentId}::uuid,1,0,'CREATE',${offlinePayloadHash},
        ${JSON.stringify(offlinePayload)}::jsonb,'PENDING'::"SyncOperationStatus")
    `;
    await admin.$executeRaw`
      INSERT INTO public."SyncInboxOperation"
        ("id","organizationId","deviceId","idempotencyKey","aggregateType","aggregateId","sequence","baseVersion","operationKind","payloadHash","payload","status")
      VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${deviceA}::uuid,${offlineWithdrawalKey},
        'student_enrollment',${offlineEnrollmentId}::uuid,2,1,'UPDATE',${offlineWithdrawalHash},
        ${JSON.stringify(offlineWithdrawalPayload)}::jsonb,'PENDING'::"SyncOperationStatus")
    `;
    assert.deepEqual(await processSyncInboxBatch(database, organizationId, 2), { processed: 2, applied: 2, failed: 0 });
    const offlineRows = await admin.$queryRaw<Array<{ status: string; syncVersion: number }>>`
      SELECT "status"::text AS "status","syncVersion" FROM public."StudentEnrollment"
      WHERE "organizationId"=${organizationId}::uuid AND "id"=${offlineEnrollmentId}::uuid
    `;
    assert.equal(offlineRows[0]?.status, "WITHDRAWN");
    assert.equal(offlineRows[0]?.syncVersion, 2);
    const offlineJournal = await admin.$queryRaw<Array<{ sequence: bigint; changeVersion: number }>>`
      SELECT "sequence","changeVersion" FROM public."SyncChange"
      WHERE "organizationId"=${organizationId}::uuid AND "entityType"='student_enrollment'
        AND "entityId"=${offlineEnrollmentId} ORDER BY "sequence"
    `;
    assert.equal(offlineJournal.length, 2);
    assert.ok(offlineJournal[0].sequence > 0n);
    assert.ok(offlineJournal[1].sequence > offlineJournal[0].sequence);
    assert.deepEqual(offlineJournal.map(row=>row.changeVersion),[1,2]);
  } finally {
    await admin.$executeRaw`DELETE FROM public."MembershipRole" WHERE "organizationId"=${organizationId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."RolePermission" WHERE "roleId" IN (${roleA}::uuid,${roleDenied}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."Role" WHERE "id" IN (${roleA}::uuid,${roleDenied}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."Organization" WHERE "id"=${organizationId}::uuid`;
    await admin.$executeRaw`DELETE FROM public."User" WHERE "id" IN (${userA}::uuid,${userDenied}::uuid)`;
    await admin.$disconnect();
  }
});
