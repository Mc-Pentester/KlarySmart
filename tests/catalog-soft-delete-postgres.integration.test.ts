import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createClassRouteHandlers } from "../src/school/classes.js";
import { createGradeRouteHandlers } from "../src/school/grades.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { AuthHttpService } from "../src/auth/http.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const enabled = process.env.CATALOG_SOFT_DELETE_POSTGRES_INTEGRATION === "1";
const databaseUrl = process.env.DATABASE_URL;
const origin = "https://school.example.test";
const tokenA = "catalog-A-abcdefghijklmnopqrstuvwxyz0123456789ab";
const tokenDenied = "catalog-D-abcdefghijklmnopqrstuvwxyz0123456789ab";

test("catalog soft-delete routes enforce PostgreSQL permissions, tenant isolation, dependencies and atomic journal/audit writes", { skip: !enabled }, async () => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the catalog soft-delete PostgreSQL integration test.");

  const admin = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const organizationA = randomUUID();
  const organizationB = randomUUID();
  const userA = randomUUID();
  const userDenied = randomUUID();
  const userB = randomUUID();
  const membershipA = randomUUID();
  const membershipDenied = randomUUID();
  const membershipB = randomUUID();
  const roleA = randomUUID();
  const roleDenied = randomUUID();
  const yearA = randomUUID();
  const classSuccess = randomUUID();
  const classProtected = randomUUID();
  const classWithAssessment = randomUUID();
  const classLinkSuccess = randomUUID();
  const classLinkProtected = randomUUID();
  const subjectSuccess = randomUUID();
  const subjectProtected = randomUUID();
  const subjectWithAssessment = randomUUID();
  const subjectLinkSuccess = randomUUID();
  const subjectLinkProtected = randomUUID();
  const foreignSubject = randomUUID();

  const principal = (userId: string, organizationId: string, membershipId: string): AuthPrincipal => ({
    userId, organizationId, membershipId, sessionId: randomUUID(),
  });
  const principals = new Map([[tokenA, principal(userA, organizationA, membershipA)],
    [tokenDenied, principal(userDenied, organizationA, membershipDenied)]]);
  const auth: Pick<AuthHttpService, "authenticate"> = {
    async authenticate(token) { return principals.get(token) ?? null; },
  };
  const database: TenantDatabase = {
    $transaction: async <T>(
      callback: (transaction: TenantTransaction) => Promise<T>,
      options?: { maxWait?: number; timeout?: number; isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" },
    ) => admin.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE klarysmart_runtime");
      return callback(transaction as unknown as TenantTransaction);
    }, options) as Promise<T>,
  };
  const classesA = createClassRouteHandlers(auth, database);
  const gradesA = createGradeRouteHandlers(auth, database);

  const request = (token: string, method: string, path: string, body?: unknown) => new Request(origin + path, {
    method,
    headers: {
      Cookie: `__Host-klarysmart_session=${token}`,
      ...(method === "GET" ? {} : { Origin: origin }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const deleteClass = (id: string, token = tokenA) =>
    classesA.classDelete(request(token, "DELETE", `/api/school/classes/${id}`));
  const deleteSubject = (id: string, token = tokenA) =>
    gradesA.subjectDelete(request(token, "DELETE", `/api/school/subjects/${id}`));
  const unlink = (classId: string, subjectId: string) =>
    gradesA.classSubjectDelete(request(tokenA, "DELETE", "/api/school/class-subjects", {
      classId, academicYearId: yearA, subjectId,
    }));

  try {
    await admin.$executeRaw`INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
      (${organizationA}::uuid,'Catalog Delete A',${"catalog-delete-a-" + organizationA},now()),
      (${organizationB}::uuid,'Catalog Delete B',${"catalog-delete-b-" + organizationB},now())`;
    await admin.$executeRaw`INSERT INTO public."User" ("id","email","displayName") VALUES
      (${userA}::uuid,${"catalog-delete-a-" + userA + "@example.invalid"},'Catalog Delete A'),
      (${userDenied}::uuid,${"catalog-delete-denied-" + userDenied + "@example.invalid"},'Catalog Delete Denied'),
      (${userB}::uuid,${"catalog-delete-b-" + userB + "@example.invalid"},'Catalog Delete B')`;
    await admin.$executeRaw`INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
      (${membershipA}::uuid,${organizationA}::uuid,${userA}::uuid,'ACTIVE'),
      (${membershipDenied}::uuid,${organizationA}::uuid,${userDenied}::uuid,'ACTIVE'),
      (${membershipB}::uuid,${organizationB}::uuid,${userB}::uuid,'ACTIVE')`;
    await admin.$executeRaw`INSERT INTO public."Role" ("id","organizationId","scopeOrganizationId","key","name") VALUES
      (${roleA}::uuid,${organizationA}::uuid,${organizationA}::uuid,'catalog-delete-admin','Catalog Delete Admin'),
      (${roleDenied}::uuid,${organizationA}::uuid,${organizationA}::uuid,'catalog-delete-denied','Catalog Delete Denied')`;
    const permissions = await admin.$queryRaw<Array<{ id: string; key: string }>>`
      SELECT "id","key" FROM public."Permission"
      WHERE "key" IN ('class.delete','subject.delete','class_subject.delete')
    `;
    assert.deepEqual(new Set(permissions.map((item) => item.key)),
      new Set(["class.delete", "subject.delete", "class_subject.delete"]),
      "catalog deletion permissions must be installed by the migration");
    for (const permission of permissions) {
      await admin.$executeRaw`INSERT INTO public."RolePermission" ("roleId","permissionId")
        VALUES (${roleA}::uuid,${permission.id}::uuid)`;
    }
    await admin.$executeRaw`INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId","roleScopeOrganizationId") VALUES
      (${organizationA}::uuid,${membershipA}::uuid,${roleA}::uuid,${organizationA}::uuid),
      (${organizationA}::uuid,${membershipDenied}::uuid,${roleDenied}::uuid,${organizationA}::uuid)`;

    await admin.$executeRaw`INSERT INTO public."AcademicYear" ("id","organizationId","name","startsOn","endsOn","status") VALUES
      (${yearA}::uuid,${organizationA}::uuid,'2026-2027',DATE '2026-08-01',DATE '2027-06-30','ACTIVE')`;
    await admin.$executeRaw`INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","name","code","gradeLevel") VALUES
      (${classSuccess}::uuid,${organizationA}::uuid,${yearA}::uuid,'Class Success','DEL-SUCCESS','1'),
      (${classProtected}::uuid,${organizationA}::uuid,${yearA}::uuid,'Class Protected','DEL-PROTECTED','2'),
      (${classWithAssessment}::uuid,${organizationA}::uuid,${yearA}::uuid,'Class Assessment','DEL-ASSESSMENT','3'),
      (${classLinkSuccess}::uuid,${organizationA}::uuid,${yearA}::uuid,'Class Link Success','DEL-LINK-OK','4'),
      (${classLinkProtected}::uuid,${organizationA}::uuid,${yearA}::uuid,'Class Link Protected','DEL-LINK-USED','5')`;
    await admin.$executeRaw`INSERT INTO public."Subject" ("id","organizationId","code","name") VALUES
      (${subjectSuccess}::uuid,${organizationA}::uuid,'DEL-SUCCESS','Subject Success'),
      (${subjectProtected}::uuid,${organizationA}::uuid,'DEL-PROTECTED','Subject Protected'),
      (${subjectWithAssessment}::uuid,${organizationA}::uuid,'DEL-ASSESSMENT','Subject Assessment'),
      (${subjectLinkSuccess}::uuid,${organizationA}::uuid,'DEL-LINK-OK','Subject Link Success'),
      (${subjectLinkProtected}::uuid,${organizationA}::uuid,'DEL-LINK-USED','Subject Link Protected'),
      (${foreignSubject}::uuid,${organizationB}::uuid,'DEL-FOREIGN','Foreign Subject')`;
    await admin.$executeRaw`INSERT INTO public."ClassSubject" ("organizationId","schoolClassId","academicYearId","subjectId") VALUES
      (${organizationA}::uuid,${classProtected}::uuid,${yearA}::uuid,${subjectProtected}::uuid),
      (${organizationA}::uuid,${classWithAssessment}::uuid,${yearA}::uuid,${subjectWithAssessment}::uuid),
      (${organizationA}::uuid,${classLinkSuccess}::uuid,${yearA}::uuid,${subjectLinkSuccess}::uuid),
      (${organizationA}::uuid,${classLinkProtected}::uuid,${yearA}::uuid,${subjectLinkProtected}::uuid)`;
    await admin.$executeRaw`INSERT INTO public."Assessment"
      ("id","organizationId","schoolClassId","academicYearId","subjectId","title","assessmentType","period","heldOn","maxPoints","coefficient","createdByUserId")
      VALUES
      (${randomUUID()}::uuid,${organizationA}::uuid,${classWithAssessment}::uuid,${yearA}::uuid,${subjectWithAssessment}::uuid,'Historical assessment','EXAM','TERM-1',DATE '2026-10-01',100,1,${userA}::uuid),
      (${randomUUID()}::uuid,${organizationA}::uuid,${classLinkProtected}::uuid,${yearA}::uuid,${subjectLinkProtected}::uuid,'Linked assessment','EXAM','TERM-1',DATE '2026-10-02',100,1,${userA}::uuid)`;

    const classDeleteResults = await Promise.all([deleteClass(classSuccess), deleteClass(classSuccess)]);
    assert.deepEqual(classDeleteResults.map((response) => response.status).sort(), [200, 404],
      "concurrent duplicate class deletion must produce one tombstone and one not-found response");
    assert.equal((await deleteClass(classProtected)).status, 409,
      "a class with an active subject association must not be deleted");
    assert.equal((await deleteClass(classWithAssessment)).status, 409,
      "a class with historical assessments must not be deleted");
    assert.equal((await deleteClass(classProtected, tokenDenied)).status, 403,
      "a membership without class.delete must be denied");

    assert.equal((await deleteSubject(subjectSuccess)).status, 200);
    assert.equal((await deleteSubject(subjectProtected)).status, 409,
      "a subject with an active class association must not be deleted");
    assert.equal((await deleteSubject(subjectWithAssessment)).status, 409,
      "a subject referenced by a historical assessment must not be deleted");
    assert.equal((await deleteSubject(foreignSubject)).status, 404,
      "a subject belonging to another tenant must not be visible or deletable");

    assert.equal((await unlink(classLinkSuccess, subjectLinkSuccess)).status, 200);
    assert.equal((await unlink(classLinkProtected, subjectLinkProtected)).status, 409,
      "a class-subject association used by an assessment must not be removed");

    const classRows = await admin.$queryRaw<Array<{ deletedAt: Date | null; syncVersion: number }>>`
      SELECT "deletedAt","syncVersion" FROM public."SchoolClass"
      WHERE "organizationId"=${organizationA}::uuid AND "id"=${classSuccess}::uuid
    `;
    assert.ok(classRows[0]?.deletedAt);
    assert.equal(classRows[0]?.syncVersion, 2);
    const subjectRows = await admin.$queryRaw<Array<{ deletedAt: Date | null; syncVersion: number }>>`
      SELECT "deletedAt","syncVersion" FROM public."Subject"
      WHERE "organizationId"=${organizationA}::uuid AND "id"=${subjectSuccess}::uuid
    `;
    assert.ok(subjectRows[0]?.deletedAt);
    assert.equal(subjectRows[0]?.syncVersion, 2);
    const linkRows = await admin.$queryRaw<Array<{ deletedAt: Date | null; syncVersion: number }>>`
      SELECT "deletedAt","syncVersion" FROM public."ClassSubject"
      WHERE "organizationId"=${organizationA}::uuid AND "schoolClassId"=${classLinkSuccess}::uuid
        AND "academicYearId"=${yearA}::uuid AND "subjectId"=${subjectLinkSuccess}::uuid
    `;
    assert.ok(linkRows[0]?.deletedAt);
    assert.equal(linkRows[0]?.syncVersion, 2);

    for (const [entityType, entityId, expectedVersion] of [
      ["school_class", classSuccess, 2],
      ["subject", subjectSuccess, 2],
      ["class_subject", [classLinkSuccess, yearA, subjectLinkSuccess].join(":"), 2],
    ] as const) {
      const journal = await admin.$queryRaw<Array<{ metadata: unknown; changeVersion: number }>>`
        SELECT "metadata","changeVersion" FROM public."SyncChange"
        WHERE "organizationId"=${organizationA}::uuid AND "entityType"=${entityType} AND "entityId"=${entityId}
        ORDER BY "sequence" DESC LIMIT 1
      `;
      assert.equal(journal[0]?.changeVersion, expectedVersion);
      const tombstone = (journal[0]?.metadata as { tombstone?: { id?: string; version?: number; deletedAt?: string } })?.tombstone;
      assert.equal(tombstone?.id, entityId);
      assert.equal(tombstone?.version, expectedVersion);
      assert.ok(tombstone?.deletedAt);
      const audit = await admin.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM public."AuditEvent"
        WHERE "organizationId"=${organizationA}::uuid AND "entityId"=${entityId}
          AND "action"=${entityType === "school_class" ? "school_class.deleted" : entityType === "subject" ? "subject.deleted" : "class_subject.deleted"}
      `;
      assert.equal(audit[0]?.count, 1, "each successful deletion must produce exactly one audit event");
    }
    const blockedRows = await admin.$queryRaw<Array<{ id: string; deletedAt: Date | null }>>`
      SELECT "id","deletedAt" FROM public."SchoolClass"
      WHERE "organizationId"=${organizationA}::uuid AND "id" IN (${classProtected}::uuid,${classWithAssessment}::uuid)
      UNION ALL
      SELECT "id","deletedAt" FROM public."SchoolClass"
      WHERE "organizationId"=${organizationA}::uuid AND "id"=${classLinkProtected}::uuid
    `;
    assert.ok(blockedRows.every((row) => row.deletedAt === null), "blocked class deletions must leave rows unchanged");
    const deniedAudit = await admin.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM public."AuditEvent"
      WHERE "organizationId"=${organizationA}::uuid AND "entityId"=${classProtected}::uuid
        AND "action"='school_class.deleted'
    `;
    assert.equal(deniedAudit[0]?.count, 0, "denied requests must not create audit records");
  } finally {
    await admin.$executeRaw`DELETE FROM public."Assessment" WHERE "organizationId" IN (${organizationA}::uuid,${organizationB}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."ClassSubject" WHERE "organizationId" IN (${organizationA}::uuid,${organizationB}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."Subject" WHERE "id" IN (${subjectSuccess}::uuid,${subjectProtected}::uuid,${subjectWithAssessment}::uuid,${subjectLinkSuccess}::uuid,${subjectLinkProtected}::uuid,${foreignSubject}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."MembershipRole" WHERE "organizationId" IN (${organizationA}::uuid,${organizationB}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."RolePermission" WHERE "roleId" IN (${roleA}::uuid,${roleDenied}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."Role" WHERE "id" IN (${roleA}::uuid,${roleDenied}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."Organization" WHERE "id" IN (${organizationA}::uuid,${organizationB}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."User" WHERE "id" IN (${userA}::uuid,${userDenied}::uuid,${userB}::uuid)`;
    await admin.$disconnect();
  }
});
