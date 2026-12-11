import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncDeviceHandlers } from "../src/school/sync-devices.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal: AuthPrincipal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};
const device = { id: "70000000-0000-4000-8000-000000000001", platform: "WEB", createdAt: "2026-12-10T00:00:00Z", lastSeenAt: "2026-12-10T00:00:00Z" };

function fixture(options: { allowed?: boolean; conflict?: boolean } = {}) {
  const queries: string[] = []; const values: unknown[][] = [];
  const auth = { async authenticate() { return principal; } };
  const tx: TenantTransaction = {
    $queryRaw: async <T>(strings: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const sql = strings.join("?"); queries.push(sql); values.push(params);
      if (sql.includes("set_config")) return [] as T;
      if (sql.includes('FROM public."Membership"')) return [{ id: principal.membershipId }] as T;
      if (sql.includes('FROM public."MembershipRole"')) return [{ grantedCount: options.allowed === false ? 0 : 1 }] as T;
      if (sql.includes('INSERT INTO public."Device"')) return (options.conflict ? [] : [device]) as T;
      if (sql.includes('FROM public."Device"')) return [device] as T;
      if (sql.includes('INSERT INTO public."AuditEvent"')) return [] as T;
      throw new Error("Unexpected SQL: " + sql);
    },
  };
  const database: TenantDatabase = { $transaction: async <T>(callback: (transaction: TenantTransaction) => Promise<T>) => callback(tx) };
  return { handlers: createSyncDeviceHandlers(auth, database), queries, values };
}
function request(method: string, url = "https://school.example.test/api/school/sync/devices", body?: unknown, origin = "https://school.example.test") {
  return new Request(url, {
    method,
    headers: {
      Cookie: "__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",
      ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: origin }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("device registration is tenant-bound, idempotent and audited", async () => {
  const f = fixture();
  const response = await f.handlers.register(request("POST", undefined, { deviceKey: "50000000-0000-4000-8000-000000000001", platform: "WEB" }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { device });
  const insert = f.queries.findIndex(sql => sql.includes('INSERT INTO public."Device"'));
  assert.ok(f.values[insert].includes(principal.organizationId));
  assert.ok(f.values[insert].includes(principal.membershipId));
  assert.match(f.queries[insert], /ON CONFLICT/);
  assert.match(f.queries[insert], /"membershipId" = EXCLUDED\."membershipId"/);
  assert.ok(f.queries.some(sql => sql.includes('INSERT INTO public."AuditEvent"')));
});

test("device identifier reuse across memberships or platforms is rejected", async () => {
  const f = fixture({ conflict: true });
  const response = await f.handlers.register(request("POST", undefined, { deviceKey: "50000000-0000-4000-8000-000000000001", platform: "WEB" }));
  assert.equal(response.status, 409);
});

test("invalid device data, cross-origin writes and missing permissions are rejected", async () => {
  const f = fixture();
  assert.equal((await f.handlers.register(request("POST", undefined, { deviceKey: "not-a-uuid", platform: "WEB" }))).status, 400);
  assert.equal((await f.handlers.register(request("POST", undefined, { deviceKey: "50000000-0000-4000-8000-000000000001", platform: "WEB" }, "https://evil.example"))).status, 403);
  const denied = fixture({ allowed: false });
  assert.equal((await denied.handlers.register(request("POST", undefined, { deviceKey: "50000000-0000-4000-8000-000000000001", platform: "WEB" }))).status, 403);
  assert.equal(denied.queries.some(sql => sql.includes('INSERT INTO public."Device"')), false);
});

test("device listing returns only the authenticated membership devices", async () => {
  const f = fixture();
  const response = await f.handlers.list(request("GET"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { devices: [device] });
  const query = f.queries.find(sql => sql.includes('FROM public."Device"'));
  assert.match(query ?? "", /"organizationId" = \?::uuid/);
  assert.match(query ?? "", /"membershipId" = \?::uuid/);
});
