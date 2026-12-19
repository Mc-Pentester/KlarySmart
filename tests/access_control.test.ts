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
    async $executeRaw(strings: TemplateStringsArray): Promise<number> {
      statements.push(strings.join(" "));
      return 1;
    },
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
      if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql.trim()) && !/\bRETURNING\b/i.test(sql)) {
        throw new Error("Prisma queryRaw cannot execute a write without RETURNING; use executeRaw.");
      }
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
      if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql.trim()) && !/\bRETURNING\b/i.test(sql)) {
        throw new Error("Prisma queryRaw cannot execute a write without RETURNING; use executeRaw.");
      }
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


test("Direction bootstrap includes the complete synchronization permission set", async () => {
  const f = setup([principal.membershipId]);
  const response = await f.handlers.bootstrap(request());
  const payload = await response.json() as { role: { permissions: string[] } };
  assert.equal(response.status, 201);
  assert.ok(payload.role.permissions.includes("sync.read"));
  assert.ok(payload.role.permissions.includes("sync.push"));
  assert.ok(payload.role.permissions.includes("sync.pull"));
  assert.ok(payload.role.permissions.includes("announcement.read"));
  assert.ok(payload.role.permissions.includes("announcement.create"));
  assert.ok(payload.role.permissions.includes("announcement.publish"));
  assert.ok(payload.role.permissions.includes("notification.read"));
  assert.ok(payload.role.permissions.includes("notification.update"));
  assert.ok(payload.role.permissions.includes("campus.delete"));
  assert.ok(payload.role.permissions.includes("report.statistics.read"));
  assert.ok(payload.role.permissions.includes("student.create"));
  assert.ok(payload.role.permissions.includes("staff.attendance.read"));
  assert.ok(payload.role.permissions.includes("staff.attendance.create"));
  assert.ok(payload.role.permissions.includes("staff.attendance.update"));
});

function accessRequest(path: string, method: string, body: unknown) {
  return new Request("https://school.example" + path, {
    method,
    headers: {
      Cookie: `__Host-klarysmart_session=${token}`,
      Origin: "https://school.example",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function accessHarness(query: (sql: string) => unknown[] = () => []) {
  const statements: string[] = [];
  const tx: TenantTransaction = {
    async $executeRaw(strings: TemplateStringsArray): Promise<number> {
      statements.push(strings.join(" "));
      return 1;
    },
    async $queryRaw<T>(strings: TemplateStringsArray): Promise<T> {
      const sql = strings.join(" ");
      statements.push(sql);
      if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql.trim()) && !/\bRETURNING\b/i.test(sql)) {
        throw new Error("Prisma queryRaw cannot execute a write without RETURNING; use executeRaw.");
      }
      if (sql.includes('FROM public."Membership" AS m')) return [{ id: principal.membershipId }] as T;
      if (sql.includes('AS "grantableCount"')) {
        const configured = query(sql);
        return (configured.length ? configured : [{ grantableCount: 1 }]) as T;
      }
      if (sql.includes('COUNT(DISTINCT permission."key")')) return [{ grantedCount: 1 }] as T;
      if (sql.includes('INSERT INTO public."MembershipRole"') && sql.includes("RETURNING")) return query(sql) as T;
      return query(sql) as T;
    },
  };
  const database: TenantDatabase = {
    async $transaction<T>(callback: (transaction: TenantTransaction) => Promise<T>): Promise<T> {
      return callback(tx);
    },
  };
  return {
    handlers: createAccessControlHandlers({ async authenticate() { return principal; } }, database),
    statements,
  };
}

test("custom role creation persists only permissions from the official catalogue", async () => {
  const f = accessHarness(sql => sql.includes('SELECT "key" FROM public."Permission"')
    ? [{ key: "student.read" }]
    : []);
  const response = await f.handlers.createRole(accessRequest(
    "/api/school/access/roles", "POST", { name: "Secrétariat", permissions: ["student.read"] },
  ));
  assert.equal(response.status, 201);
  assert.ok(f.statements.some(sql => sql.includes('INSERT INTO public."Role"')));
  assert.ok(f.statements.some(sql => sql.includes('INSERT INTO public."RolePermission"')));
  assert.ok(f.statements.some(sql => sql.includes("'role.created'")));
});

test("custom role creation rejects permissions outside the official catalogue", async () => {
  const f = accessHarness();
  const response = await f.handlers.createRole(accessRequest(
    "/api/school/access/roles", "POST", { name: "Administrateur", permissions: ["unknown.permission"] },
  ));
  assert.equal(response.status, 400);
  assert.equal(f.statements.some(sql => sql.includes('INSERT INTO public."Role"')), false);
});

test("role assignment refuses a role belonging to another school", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "status" FROM public."Membership"')) return [{ status: "ACTIVE" }];
    if (sql.includes('SELECT "id" FROM public."Role"')) return [];
    return [];
  });
  const response = await f.handlers.assignRole(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/roles",
    "POST",
    { roleId: "50000000-0000-4000-8000-000000000001" },
  ));
  assert.equal(response.status, 404);
  assert.equal(f.statements.some(sql => sql.includes('INSERT INTO public."MembershipRole"')), false);
});

test("role assignment rejects permissions the acting administrator does not hold", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "status" FROM public."Membership"')) return [{ status: "ACTIVE" }];
    if (sql.includes('SELECT "id" FROM public."Role"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes('SELECT p."key" FROM public."RolePermission"')) return [{ key: "payment.refund" }];
    if (sql.includes('AS "grantableCount"')) return [{ grantableCount: 0 }];
    return [];
  });
  const response = await f.handlers.assignRole(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/roles",
    "POST",
    { roleId: "50000000-0000-4000-8000-000000000001" },
  ));
  assert.equal(response.status, 403);
  assert.equal(f.statements.some(sql => sql.includes('INSERT INTO public."MembershipRole"')), false);
});

test("role assignment serializes with other administrator-changing operations", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "status" FROM public."Membership"')) return [{ status: "ACTIVE" }];
    if (sql.includes('SELECT "id" FROM public."Role"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes('SELECT p."key" FROM public."RolePermission"')) return [{ key: "student.read" }];
    if (sql.includes('INSERT INTO public."MembershipRole"') && sql.includes("RETURNING")) return [{ roleId: "50000000-0000-4000-8000-000000000001" }];
    return [];
  });
  const response = await f.handlers.assignRole(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/roles",
    "POST",
    { roleId: "50000000-0000-4000-8000-000000000001" },
  ));
  assert.equal(response.status, 200);
  assert.ok(f.statements.some(sql => sql.includes("pg_advisory_xact_lock")));
});

test("role assignment records a tenant-scoped membership grant and audit event", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "status" FROM public."Membership"')) return [{ status: "ACTIVE" }];
    if (sql.includes('SELECT "id" FROM public."Role"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes('SELECT p."key" FROM public."RolePermission"')) return [{ key: "student.read" }];
    if (sql.includes('INSERT INTO public."MembershipRole"') && sql.includes("RETURNING")) return [{ roleId: "50000000-0000-4000-8000-000000000001" }];
    return [];
  });
  const response = await f.handlers.assignRole(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/roles",
    "POST",
    { roleId: "50000000-0000-4000-8000-000000000001" },
  ));
  assert.equal(response.status, 200);
  assert.ok(f.statements.some(sql => sql.includes('INSERT INTO public."MembershipRole"')));
  assert.ok(f.statements.some(sql => sql.includes("'membership.role_assigned'")));
});


test("role editing rejects adding permissions the acting administrator does not hold", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "id" FROM public."Role"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes('SELECT "key" FROM public."Permission"')) return [{ key: "payment.refund" }];
    if (sql.includes('AS "grantableCount"')) return [{ grantableCount: 0 }];
    return [];
  });
  const response = await f.handlers.updateRole(accessRequest(
    "/api/school/access/roles/50000000-0000-4000-8000-000000000001",
    "PATCH",
    { name: "Secrétariat", permissions: ["payment.refund"] },
  ));
  assert.equal(response.status, 403);
  assert.equal(f.statements.some(sql => sql.includes('DELETE FROM public."RolePermission"')), false);
});

test("editing an administrative role preserves an administrator whose grants span multiple roles", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "id" FROM public."Role"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes('SELECT "key" FROM public."Permission"')) return [{ key: "student.read" }];
    if (sql.includes("AS admin")) return [{ admin: true }];
    if (sql.includes('GROUP BY other_mr."membershipId"')) return [{ count: 1 }];
    return [];
  });
  const response = await f.handlers.updateRole(accessRequest(
    "/api/school/access/roles/50000000-0000-4000-8000-000000000001",
    "PATCH",
    { name: "Secrétariat", permissions: ["student.read"] },
  ));
  assert.equal(response.status, 409);
  assert.ok(f.statements.some(sql => sql.includes('GROUP BY other_mr."membershipId"')));
  assert.equal(f.statements.some(sql => sql.includes('DELETE FROM public."RolePermission"')), false);
});

test("role removal deletes only an existing assignment and writes an audit event", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "status" FROM public."Membership"')) return [{ status: "ACTIVE" }];
    if (sql.includes('SELECT "roleId" AS id FROM public."MembershipRole"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes("AS admin")) return [{ admin: false }];
    return [];
  });
  const response = await f.handlers.unassignRole(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/roles",
    "DELETE",
    { roleId: "50000000-0000-4000-8000-000000000001" },
  ));
  assert.equal(response.status, 200);
  assert.ok(f.statements.some(sql => sql.includes('DELETE FROM public."MembershipRole"')));
  assert.ok(f.statements.some(sql => sql.includes("'membership.role_removed'")));
});


test("a LEFT member cannot be reactivated through the member update route", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "id","status" FROM public."Membership"')) return [{ id: "40000000-0000-4000-8000-000000000002", status: "LEFT" }];
    return [];
  });
  const response = await f.handlers.updateMember(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002", "PATCH", { status: "ACTIVE" },
  ));
  assert.equal(response.status, 409);
  assert.equal(f.statements.some(sql => sql.includes('UPDATE public."Membership"')), false);
});

test("a SUSPENDED member can be reactivated", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "id","status" FROM public."Membership"')) return [{ id: "40000000-0000-4000-8000-000000000002", status: "SUSPENDED" }];
    return [];
  });
  const response = await f.handlers.updateMember(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002", "PATCH", { status: "ACTIVE" },
  ));
  assert.equal(response.status, 200);
  assert.ok(f.statements.some(sql => sql.includes('UPDATE public."Membership"')));
});

test("repeated role assignment does not create a duplicate audit event", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "status" FROM public."Membership"')) return [{ status: "ACTIVE" }];
    if (sql.includes('SELECT "id" FROM public."Role"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes('INSERT INTO public."MembershipRole"') && sql.includes("RETURNING")) return [];
    return [];
  });
  const response = await f.handlers.assignRole(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/roles",
    "POST",
    { roleId: "50000000-0000-4000-8000-000000000001" },
  ));
  const payload = await response.json() as { assigned: boolean; unchanged: boolean };
  assert.equal(response.status, 200);
  assert.equal(payload.assigned, false);
  assert.equal(payload.unchanged, true);
  assert.equal(f.statements.some(sql => sql.includes("'membership.role_assigned'")), false);
});


test("INVITED membership cannot be suspended through the status endpoint", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "id","status" FROM public."Membership"')) return [{ id: "40000000-0000-4000-8000-000000000002", status: "INVITED" }];
    return [];
  });
  const response = await f.handlers.suspendMember(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/suspend",
    "PATCH",
    { status: "SUSPENDED" },
  ));
  assert.equal(response.status, 409);
  assert.equal(f.statements.some(sql => sql.includes('UPDATE public."Membership"')), false);
});

test("LEFT membership cannot be suspended through the status endpoint", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "id","status" FROM public."Membership"')) return [{ id: "40000000-0000-4000-8000-000000000002", status: "LEFT" }];
    return [];
  });
  const response = await f.handlers.suspendMember(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/suspend",
    "PATCH",
    { status: "SUSPENDED" },
  ));
  assert.equal(response.status, 409);
  assert.equal(f.statements.some(sql => sql.includes('UPDATE public."Membership"')), false);
});

test("removing one admin role is allowed when the member retains admin grants through another role", async () => {
  const f = accessHarness(sql => {
    if (sql.includes('SELECT "status" FROM public."Membership"')) return [{ status: "ACTIVE" }];
    if (sql.includes('SELECT "roleId" AS id FROM public."MembershipRole"')) return [{ id: "50000000-0000-4000-8000-000000000001" }];
    if (sql.includes("AS admin")) return [{ admin: true }];
    if (sql.includes('AND mr."roleId"<>')) return [{ permissionCount: 2 }];
    return [];
  });
  const response = await f.handlers.unassignRole(accessRequest(
    "/api/school/access/members/40000000-0000-4000-8000-000000000002/roles",
    "DELETE",
    { roleId: "50000000-0000-4000-8000-000000000001" },
  ));
  assert.equal(response.status, 200);
  assert.ok(f.statements.some(sql => sql.includes('AND mr."roleId"<>')));
  assert.ok(f.statements.some(sql => sql.includes('DELETE FROM public."MembershipRole"')));
});
