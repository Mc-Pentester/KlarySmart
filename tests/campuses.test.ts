import assert from "node:assert/strict";
import { test } from "node:test";
import { createCampusRouteHandlers } from "../src/school/campuses.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal: AuthPrincipal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};
const campus = {
  id: "20000000-0000-4000-8000-000000000001",
  name: "Campus Central",
  code: "CENTRAL",
  syncVersion: 1,
  createdAt: "2026-12-08T00:00:00.000Z",
  updatedAt: "2026-12-08T00:00:00.000Z",
};

function fixture(options: { allowed?: boolean; duplicate?: boolean } = {}) {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const executions: string[] = [];
  const auth = { async authenticate(): Promise<AuthPrincipal> { return principal; } };
  const tx: TenantTransaction = {
    async $queryRaw<T>(strings: TemplateStringsArray, ...params: unknown[]): Promise<T> {
      const sql = strings.join("?");
      queries.push(sql);
      values.push(params);
      if (sql.includes("set_config")) return [{ organizationId: principal.organizationId }] as T;
      if (sql.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
      if (sql.includes('FROM public."MembershipRole"')) {
        return [{ grantedCount: options.allowed === false ? 0 : 1 }] as T;
      }
      if (sql.includes('FROM public."Campus"')) return [campus] as T;
      if (sql.includes('INSERT INTO public."Campus"')) return (options.duplicate ? [] : [campus]) as T;
      if (sql.includes('UPDATE public."Campus"') && sql.includes('"deletedAt" = now()')) return [{ ...campus, syncVersion: 2, deletedAt: "2026-12-19T12:00:00.000Z" }] as T;
      if (sql.includes('UPDATE public."Campus"')) return [{ ...campus, name: "Campus Nord", syncVersion: 2 }] as T;
      throw new Error("Unexpected SQL in test: " + sql);
    },
    async $executeRaw(strings: TemplateStringsArray, ...params: unknown[]): Promise<number> {
      executions.push(strings.join("?"));
      values.push(params);
      return 1;
    },
  };
  const database: TenantDatabase = {
    async $transaction<T>(callback: (transaction: TenantTransaction) => Promise<T>): Promise<T> {
      return callback(tx);
    },
  };
  return { handlers: createCampusRouteHandlers(auth, database), queries, values, executions };
}

function request(method: string, url = "https://school.example.test/api/school/campuses", body?: unknown): Request {
  return new Request(url, {
    method,
    headers: {
      Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",
      ...(method === "GET" ? {} : { Origin: "https://school.example.test" }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("campus list is authenticated, permission-guarded and tenant-scoped", async () => {
  const f = fixture();
  const response = await f.handlers.list(request("GET"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { campuses: [campus] });
  const query = f.queries.find((sql) => sql.includes('FROM public."Campus"'));
  assert.match(query ?? "", /"organizationId" = \?::uuid/);
  assert.ok(f.values.some((params) => params.includes(principal.organizationId)));
});

test("campus creation normalizes code and uses authenticated organization", async () => {
  const f = fixture();
  const response = await f.handlers.create(request("POST", undefined, { name: " Campus Central ", code: "central" }));
  assert.equal(response.status, 201);
  const insertValues = f.values.find((params, index) => f.queries[index]?.includes('INSERT INTO public."Campus"'));
  assert.ok(insertValues?.includes(principal.organizationId));
  assert.ok(insertValues?.includes("CENTRAL"));
  assert.equal(f.executions.length, 2, "campus creation and its journal entry commit in the same transaction");
  assert.ok(f.executions.some(sql => sql.includes('INSERT INTO public."SyncChange"')));
});

test("duplicate campus code returns conflict without leaking database details", async () => {
  const f = fixture({ duplicate: true });
  const response = await f.handlers.create(request("POST", undefined, { name: "Autre campus", code: "central" }));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "Ce code de campus existe déjà." });
});

test("missing campus permission prevents the school query", async () => {
  const f = fixture({ allowed: false });
  const response = await f.handlers.list(request("GET"));
  assert.equal(response.status, 403);
  assert.equal(f.queries.some((sql) => sql.includes('FROM public."Campus"')), false);
});

test("campus creation rejects malformed or oversized domain values", async () => {
  const f = fixture();
  const response = await f.handlers.create(request("POST", undefined, { name: " ", code: "bad code" }));
  assert.equal(response.status, 400);
  assert.equal(f.queries.some((sql) => sql.includes('INSERT INTO public."Campus"')), false);
});

test("campus rename scopes the update to the authenticated organization", async () => {
  const f = fixture();
  const url = `https://school.example.test/api/school/campuses/${campus.id}`;
  const response = await f.handlers.rename(request("PATCH", url, { name: "Campus Nord" }));
  assert.equal(response.status, 200);
  const updateValues = f.values.find((params, index) => f.queries[index]?.includes('UPDATE public."Campus"'));
  assert.ok(updateValues?.includes(principal.organizationId));
  assert.ok(updateValues?.includes(campus.id));
  assert.ok(f.queries.some(sql => sql.includes('"syncVersion" = "syncVersion" + 1')));
  assert.equal(f.executions.length, 2, "campus rename and its journal entry commit in the same transaction");
});

test("campus mutations reject cross-origin requests before database writes", async () => {
  const f = fixture();
  const req = new Request("https://school.example.test/api/school/campuses", {
    method: "POST",
    headers: {
      Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",
      "Content-Type": "application/json",
      Origin: "https://attacker.example",
    },
    body: JSON.stringify({ name: "Campus", code: "CAMPUS" }),
  });
  const response = await f.handlers.create(req);
  assert.equal(response.status, 403);
  assert.equal(f.queries.some((sql) => sql.includes('INSERT INTO public."Campus"')), false);
});


test("campus soft delete is permission-guarded, tenant-scoped, audited and journaled as a tombstone", async () => {
  const f = fixture();
  const url = `https://school.example.test/api/school/campuses/${campus.id}`;
  const response = await f.handlers.delete(request("DELETE", url));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: true, campusId: campus.id, syncVersion: 2 });
  const update = f.queries.find(sql => sql.includes('UPDATE public."Campus"') && sql.includes('"deletedAt" = now()'));
  assert.ok(update);
  assert.ok(update?.includes('"organizationId" = ?::uuid'));
  assert.ok(f.values.some(params => params.includes(principal.organizationId) && params.includes(campus.id)));
  assert.ok(f.executions.some(sql => sql.includes('INSERT INTO public."SyncChange"')));
  assert.ok(f.executions.some(sql => sql.includes("'campus'") && sql.includes("'tombstone'")));
  assert.ok(f.executions.some(sql => sql.includes('INSERT INTO public."AuditEvent"')));
  assert.equal(f.executions.length, 3, "soft delete, sync tombstone and audit event share one tenant transaction");
});

test("campus delete permission denial prevents the soft delete", async () => {
  const f = fixture({ allowed: false });
  const url = `https://school.example.test/api/school/campuses/${campus.id}`;
  const response = await f.handlers.delete(request("DELETE", url));
  assert.equal(response.status, 403);
  assert.equal(f.queries.some(sql => sql.includes('UPDATE public."Campus"')), false);
});

test("campus delete rejects cross-origin requests before database writes", async () => {
  const f = fixture();
  const req = new Request(`https://school.example.test/api/school/campuses/${campus.id}`, {
    method: "DELETE",
    headers: {
      Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",
      Origin: "https://attacker.example",
    },
  });
  const response = await f.handlers.delete(req);
  assert.equal(response.status, 403);
  assert.equal(f.queries.some(sql => sql.includes('UPDATE public."Campus"')), false);
});
