import assert from "node:assert/strict";
import { test } from "node:test";
import { createStaffRouteHandlers } from "../src/school/staff.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal: AuthPrincipal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};
const staffMember = {
  id: "70000000-0000-4000-8000-000000000001",
  employeeNumber: "EMP-001", firstName: "Jean", lastName: "Pierre",
  email: "jean@example.test", phone: "+50912345678", position: "Enseignant",
  department: "Sciences", hireDate: "2026-09-01", status: "ACTIVE",
  campusId: null, campusName: null,
  createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z",
};

function fixture(options: { allowed?: boolean; duplicate?: boolean; missing?: boolean } = {}) {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const auth = { async authenticate() { return principal; } };
  const tx: TenantTransaction = {
    $queryRaw: async <T>(strings: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const sql = strings.join("?");
      queries.push(sql); values.push(params);
      if (sql.includes("set_config")) return [] as T;
      if (sql.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
      if (sql.includes('FROM public."MembershipRole"')) return [{ grantedCount: options.allowed === false ? 0 : 1 }] as T;
      if (sql.includes('INSERT INTO public."StaffMember"')) return (options.duplicate ? [] : [staffMember]) as T;
      if (sql.includes('UPDATE public."StaffMember"')) return (options.missing ? [] : [staffMember]) as T;
      if (sql.includes('FROM public."StaffMember"') && sql.includes("count(*)")) return [{ count: 1 }] as T;
      if (sql.includes('FROM public."StaffMember"')) return [staffMember] as T;
      throw new Error("Unexpected SQL: " + sql);
    },
  };
  const database: TenantDatabase = {
    $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx),
  };
  return { handlers: createStaffRouteHandlers(auth, database), queries, values };
}

function request(method: string, url = "https://school.example.test/api/school/staff", body?: unknown, origin = "https://school.example.test") {
  return new Request(url, {
    method,
    headers: {
      Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",
      ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: origin }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("staff listing is tenant-scoped, filtered and paginated", async () => {
  const f = fixture();
  const response = await f.handlers.list(request("GET", "https://school.example.test/api/school/staff?search=Jean&campusId=20000000-0000-4000-8000-000000000001&status=ACTIVE&page=2&limit=10"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { staff: [staffMember], total: 1, page: 2, limit: 10 });
  const query = f.queries.find((sql) => sql.includes('FROM public."StaffMember" s') && !sql.includes("count(*)"));
  assert.match(query ?? "", /"organizationId"=\?::uuid/);
  assert.ok(f.values.some((params) => params.includes(principal.organizationId)));
});

test("staff creation normalizes employee number and binds the authenticated tenant", async () => {
  const f = fixture();
  const response = await f.handlers.create(request("POST", undefined, {
    employeeNumber: " emp-001 ", firstName: " Jean ", lastName: " Pierre ",
    position: " Enseignant ", email: " JEAN@EXAMPLE.TEST ",
  }));
  assert.equal(response.status, 201);
  const insert = f.queries.findIndex((sql) => sql.includes('INSERT INTO public."StaffMember"'));
  assert.ok(f.values[insert].includes(principal.organizationId));
  assert.ok(f.values[insert].includes("EMP-001"));
  assert.ok(f.values[insert].includes("jean@example.test"));
});

test("duplicate employee number or email returns a conflict", async () => {
  const f = fixture({ duplicate: true });
  const response = await f.handlers.create(request("POST", undefined, {
    employeeNumber: "EMP-001", firstName: "Jean", lastName: "Pierre", position: "Enseignant",
  }));
  assert.equal(response.status, 409);
  assert.doesNotMatch(await response.text(), /duplicate key|SQLSTATE|StaffMember_org/);
});

test("invalid staff data, invalid status filters and cross-origin writes are rejected", async () => {
  const f = fixture();
  const invalid = await f.handlers.create(request("POST", undefined, {
    employeeNumber: "EMP-002", firstName: "", lastName: "Pierre", position: "Enseignant",
  }));
  assert.equal(invalid.status, 400);
  const invalidFilter = await f.handlers.list(request("GET", "https://school.example.test/api/school/staff?status=UNKNOWN"));
  assert.equal(invalidFilter.status, 400);
  const csrf = await f.handlers.create(request("POST", undefined, {
    employeeNumber: "EMP-002", firstName: "Jean", lastName: "Pierre", position: "Enseignant",
  }, "https://evil.example"));
  assert.equal(csrf.status, 403);
  assert.equal(f.queries.some((sql) => sql.includes('INSERT INTO public."StaffMember"')), false);
});

test("staff update changes permitted fields and remains organization-scoped", async () => {
  const f = fixture();
  const url = "https://school.example.test/api/school/staff/" + staffMember.id;
  const response = await f.handlers.update(request("PATCH", url, { status: "ON_LEAVE", department: "Direction" }));
  assert.equal(response.status, 200);
  const update = f.queries.findIndex((sql) => sql.includes('UPDATE public."StaffMember"'));
  assert.ok(f.values[update].includes(principal.organizationId));
  assert.ok(f.values[update].includes("ON_LEAVE"));
  assert.match(f.queries[update], /"id"=\?::uuid AND "organizationId"=\?::uuid/);
});

test("staff update returns not found for a record outside the authenticated tenant", async () => {
  const f = fixture({ missing: true });
  const response = await f.handlers.update(request("PATCH", "https://school.example.test/api/school/staff/" + staffMember.id, { status: "INACTIVE" }));
  assert.equal(response.status, 404);
});

test("missing staff permission prevents staff data queries", async () => {
  const f = fixture({ allowed: false });
  const response = await f.handlers.list(request("GET"));
  assert.equal(response.status, 403);
  assert.equal(f.queries.some((sql) => sql.includes('FROM public."StaffMember" s')), false);
});
