import assert from "node:assert/strict";
import { test } from "node:test";
import { createAccessControlHandlers } from "../src/school/access-control.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};
const token = "A".repeat(43);

function setup(activeMemberships: string[]) {
  const statements: string[] = [];
  const tx: TenantTransaction = {
    async $queryRaw<T>(strings: TemplateStringsArray): Promise<T> {
      const sql = strings.join(" ");
      statements.push(sql);
      if (sql.includes("FROM public.\"Membership\" AS m")) return [{ id: principal.membershipId }] as T;
      if (sql.includes("set_config")) return [] as T;
      if (sql.includes("ORDER BY \"id\" FOR UPDATE")) return activeMemberships.map(id => ({ id })) as T;
      if (sql.includes('COUNT(*)::int AS count FROM public."MembershipRole"')) return [{ count: 0 }] as T;
      if (sql.includes('SELECT "id" FROM public."Role"')) return [] as T;
      return [] as T;
    },
  };
  const database: TenantDatabase = {
    async $transaction<T>(callback: (transaction: TenantTransaction) => Promise<T>): Promise<T> {
      return callback(tx);
    },
  };
  const auth = { async authenticate() { return principal; } };
  return { handlers: createAccessControlHandlers(auth, database), statements };
}
function request() {
  return new Request("https://school.example/api/school/access/bootstrap", {
    method: "POST",
    headers: { Cookie: `__Host-klarysmart_session=${token}`, Origin: "https://school.example", "Content-Type": "application/json" },
    body: "{}",
  });
}

test("initial Direction bootstrap is allowed only for the sole active member", async () => {
  const f = setup([principal.membershipId]);
  const response = await f.handlers.bootstrap(request());
  assert.equal(response.status, 201);
  assert.ok(f.statements.some(sql => sql.includes('INSERT INTO public."Role"')));
  assert.ok(f.statements.some(sql => sql.includes('INSERT INTO public."RolePermission"')));
  assert.ok(f.statements.some(sql => sql.includes('INSERT INTO public."MembershipRole"')));
});

test("initial Direction bootstrap refuses an organization with multiple active members", async () => {
  const f = setup([principal.membershipId, "40000000-0000-4000-8000-000000000002"]);
  const response = await f.handlers.bootstrap(request());
  assert.equal(response.status, 409);
  assert.equal(f.statements.some(sql => sql.includes('INSERT INTO public."Role"')), false);
  assert.equal(f.statements.some(sql => sql.includes('INSERT INTO public."MembershipRole"')), false);
});

test("an active member cannot be suspended when they are the last effective administrator", async () => {
  const statements: string[] = [];
  const tx: TenantTransaction = {
    async $queryRaw<T>(strings: TemplateStringsArray): Promise<T> {
      const sql = strings.join(" ");
      statements.push(sql);
      if (sql.includes('FROM public."Membership" AS m')) return [{ id: principal.membershipId }] as T;
      if (sql.includes('COUNT(DISTINCT permission."key")')) return [{ grantedCount: 1 }] as T;
      if (sql.includes('SELECT "id","status" FROM public."Membership"')) return [{ id: principal.membershipId, status: "ACTIVE" }] as T;
      if (sql.includes("active_admins")) return [{ count: 1 }] as T;
      if (sql.includes('"permissionCount"')) return [{ permissionCount: 2 }] as T;
      return [] as T;
    },
  };
  const database: TenantDatabase = {
    async $transaction<T>(callback: (transaction: TenantTransaction) => Promise<T>): Promise<T> {
      return callback(tx);
    },
  };
  const handlers = createAccessControlHandlers({ async authenticate() { return principal; } }, database);
  const response = await handlers.suspendMember(new Request("https://school.example/api/school/access/members/" + principal.membershipId, {
    method: "PATCH",
    headers: { Cookie: `__Host-klarysmart_session=${token}`, Origin: "https://school.example", "Content-Type": "application/json" },
    body: JSON.stringify({ status: "SUSPENDED" }),
  }));
  assert.equal(response.status, 409);
  assert.equal(statements.some(sql => sql.includes('UPDATE public."Membership"')), false);
});

test("user.update cannot be used to suspend a member without user.suspend", async () => {
  const statements: string[] = [];
  const tx: TenantTransaction = {
    async $queryRaw<T>(strings: TemplateStringsArray): Promise<T> {
      const sql = strings.join(" ");
      statements.push(sql);
      if (sql.includes('FROM public."Membership" AS m')) return [{ id: principal.membershipId }] as T;
      if (sql.includes('COUNT(DISTINCT permission."key")')) return [{ grantedCount: 1 }] as T;
      return [] as T;
    },
  };
  const database: TenantDatabase = {
    async $transaction<T>(callback: (transaction: TenantTransaction) => Promise<T>): Promise<T> {
      return callback(tx);
    },
  };
  const handlers = createAccessControlHandlers({ async authenticate() { return principal; } }, database);
  const response = await handlers.updateMember(new Request("https://school.example/api/school/access/members/" + principal.membershipId, {
    method: "PATCH",
    headers: { Cookie: `__Host-klarysmart_session=${token}`, Origin: "https://school.example", "Content-Type": "application/json" },
    body: JSON.stringify({ status: "SUSPENDED" }),
  }));
  assert.equal(response.status, 400);
  assert.equal(statements.some(sql => sql.includes('UPDATE public."Membership"')), false);
});
