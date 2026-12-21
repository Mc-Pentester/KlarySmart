import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createCampusRouteHandlers } from "../src/school/campuses.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { AuthHttpService } from "../src/auth/http.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const enabled = process.env.CAMPUS_ROUTES_POSTGRES_INTEGRATION === "1";
const databaseUrl = process.env.DATABASE_URL;

test("Campus HTTP handlers enforce persisted permissions and tenant isolation on real PostgreSQL", { skip: !enabled }, async () => {
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the Campus routes PostgreSQL integration test.");

  const admin = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const organizationA = randomUUID();
  const organizationB = randomUUID();
  const userA = randomUUID();
  const userB = randomUUID();
  const deniedUser = randomUUID();
  const membershipA = randomUUID();
  const membershipB = randomUUID();
  const deniedMembership = randomUUID();
  const deviceA = randomUUID();
  const roleA = randomUUID();
  const deniedRole = randomUUID();
  const campusA = randomUUID();
  const campusB = randomUUID();
  const protectedCampus = randomUUID();

  const principal = (userId: string, organizationId: string, membershipId: string): AuthPrincipal => ({
    userId,
    organizationId,
    membershipId,
    sessionId: randomUUID(),
  });

  const database: TenantDatabase = {
    $transaction: async <T>(
      callback: (transaction: TenantTransaction) => Promise<T>,
      options?: { maxWait?: number; timeout?: number; isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" },
    ) => admin.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE klarysmart_runtime");
      return callback(transaction as unknown as TenantTransaction);
    }, options) as Promise<T>,
  };

  const makeHandlers = (identity: AuthPrincipal) => {
    const auth: Pick<AuthHttpService, "authenticate"> = {
      async authenticate(token: string) {
        return token === "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN" ? identity : null;
      },
    };
    return createCampusRouteHandlers(auth, database);
  };

  const request = (method: string, path: string, body?: unknown) => new Request(
    `https://school.example.test${path}`,
    {
      method,
      headers: {
        Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",
        ...(method === "GET" ? {} : { Origin: "https://school.example.test" }),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  );

  try {
    await admin.$executeRaw`INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
      (${organizationA}::uuid,'Campus Route A',${"campus-route-a-" + organizationA},now()),
      (${organizationB}::uuid,'Campus Route B',${"campus-route-b-" + organizationB},now())`;
    await admin.$executeRaw`INSERT INTO public."User" ("id","email","displayName") VALUES
      (${userA}::uuid,${"campus-route-a-" + userA + "@example.invalid"},'Campus Route A'),
      (${userB}::uuid,${"campus-route-b-" + userB + "@example.invalid"},'Campus Route B'),
      (${deniedUser}::uuid,${"campus-route-denied-" + deniedUser + "@example.invalid"},'Campus Route Denied')`;
    await admin.$executeRaw`INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
      (${membershipA}::uuid,${organizationA}::uuid,${userA}::uuid,'ACTIVE'),
      (${membershipB}::uuid,${organizationB}::uuid,${userB}::uuid,'ACTIVE'),
      (${deniedMembership}::uuid,${organizationA}::uuid,${deniedUser}::uuid,'ACTIVE')`;
    await admin.$executeRaw`INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform")
      VALUES (${deviceA}::uuid,${organizationA}::uuid,${membershipA}::uuid,${"campus-route-" + deviceA},'WEB')`;
    await admin.$executeRaw`INSERT INTO public."Role" ("id","organizationId","key","name") VALUES
      (${roleA}::uuid,${organizationA}::uuid,'campus-route-admin','Campus Route Admin'),
      (${deniedRole}::uuid,${organizationA}::uuid,'campus-route-denied','Campus Route Denied')`;

    const permissions = await admin.$queryRaw<Array<{ id: string; key: string }>>`
      SELECT "id","key" FROM public."Permission"
      WHERE "key" IN ('campus.read','campus.create','campus.update','campus.delete')
    `;
    assert.deepEqual(new Set(permissions.map((permission) => permission.key)),
      new Set(["campus.read", "campus.create", "campus.update", "campus.delete"]),
      "Campus permissions must be seeded");
    for (const permission of permissions) {
      await admin.$executeRaw`INSERT INTO public."RolePermission" ("roleId","permissionId")
        VALUES (${roleA}::uuid,${permission.id}::uuid)`;
    }
    await admin.$executeRaw`INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId") VALUES
      (${organizationA}::uuid,${membershipA}::uuid,${roleA}::uuid),
      (${organizationA}::uuid,${deniedMembership}::uuid,${deniedRole}::uuid)`;

    await admin.$executeRaw`INSERT INTO public."Campus" ("id","organizationId","name","code") VALUES
      (${campusA}::uuid,${organizationA}::uuid,'Campus A','CAMPUS-A'),
      (${campusB}::uuid,${organizationB}::uuid,'Campus B','CAMPUS-B'),
      (${protectedCampus}::uuid,${organizationA}::uuid,'Campus Protected','PROTECTED')`;

    const handlersA = makeHandlers(principal(userA, organizationA, membershipA));
    const handlersDenied = makeHandlers(principal(deniedUser, organizationA, deniedMembership));

    const listed = await handlersA.list(request("GET", "/api/school/campuses"));
    assert.equal(listed.status, 200);
    const listedBody = await listed.json() as { campuses: Array<{ id: string }> };
    assert.deepEqual(listedBody.campuses.map((campus) => campus.id).sort(), [campusA, protectedCampus].sort(),
      "tenant A must only receive its own active campuses");

    const crossTenantRename = await handlersA.rename(
      request("PATCH", `/api/school/campuses/${campusB}`, { name: "Intrusion" }),
    );
    assert.equal(crossTenantRename.status, 404, "tenant A must not rename tenant B campus");

    const renamed = await handlersA.rename(
      request("PATCH", `/api/school/campuses/${campusA}`, { name: "Campus Nord" }),
    );
    assert.equal(renamed.status, 200);
    const renamedBody = await renamed.json() as { campus: { name: string; syncVersion: number } };
    assert.equal(renamedBody.campus.name, "Campus Nord");
    assert.equal(renamedBody.campus.syncVersion, 2);

    const deniedCreate = await handlersDenied.create(
      request("POST", "/api/school/campuses", { name: "No Access", code: "NO-ACCESS" }),
    );
    assert.equal(deniedCreate.status, 403, "membership without campus.create must be denied");

    const deniedRename = await handlersDenied.rename(
      request("PATCH", `/api/school/campuses/${protectedCampus}`, { name: "Unauthorized" }),
    );
    assert.equal(deniedRename.status, 403, "membership without campus.update must be denied");

    const deniedDelete = await handlersDenied.delete(
      request("DELETE", `/api/school/campuses/${protectedCampus}`),
    );
    assert.equal(deniedDelete.status, 403, "membership without campus.delete must be denied");

    const deleted = await handlersA.delete(request("DELETE", `/api/school/campuses/${campusA}`));
    assert.equal(deleted.status, 200);
    const persisted = await admin.$queryRaw<Array<{ deletedAt: Date | null; syncVersion: number }>>`
      SELECT "deletedAt","syncVersion" FROM public."Campus"
      WHERE "organizationId"=${organizationA}::uuid AND "id"=${campusA}::uuid
    `;
    assert.ok(persisted[0]?.deletedAt, "authorized delete must persist a soft-delete tombstone");
    assert.equal(persisted[0]?.syncVersion, 3);
    const journal = await admin.$queryRaw<Array<{ metadata: unknown }>>`
      SELECT "metadata" FROM public."SyncChange"
      WHERE "organizationId"=${organizationA}::uuid AND "entityType"='campus'
        AND "entityId"=${campusA} ORDER BY "changeVersion" DESC LIMIT 1
    `;
    assert.equal((journal[0]?.metadata as { tombstone?: { id?: string } })?.tombstone?.id, campusA);
    const audit = await admin.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM public."AuditEvent"
      WHERE "organizationId"=${organizationA}::uuid AND "action"='campus.deleted' AND "entityId"=${campusA}
    `;
    assert.equal(audit[0]?.count, 1, "authorized delete must create one audit event");

    const protectedRow = await admin.$queryRaw<Array<{ name: string; deletedAt: Date | null }>>`
      SELECT "name","deletedAt" FROM public."Campus"
      WHERE "organizationId"=${organizationA}::uuid AND "id"=${protectedCampus}::uuid
    `;
    assert.equal(protectedRow[0]?.name, "Campus Protected");
    assert.equal(protectedRow[0]?.deletedAt, null, "denied delete must not mutate the campus");
  } finally {
    await admin.$executeRaw`DELETE FROM public."MembershipRole" WHERE "organizationId" IN (${organizationA}::uuid,${organizationB}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."RolePermission" WHERE "roleId" IN (${roleA}::uuid,${deniedRole}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."Role" WHERE "id" IN (${roleA}::uuid,${deniedRole}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."Organization" WHERE "id" IN (${organizationA}::uuid,${organizationB}::uuid)`;
    await admin.$executeRaw`DELETE FROM public."User" WHERE "id" IN (${userA}::uuid,${userB}::uuid,${deniedUser}::uuid)`;
    await admin.$disconnect();
  }
});
