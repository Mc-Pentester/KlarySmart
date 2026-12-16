import assert from "node:assert/strict";
import { test } from "node:test";
import { createTenantContextMiddleware, type TenantDatabase, type TenantTransaction } from "../src/auth/tenant-context.js";
import type { AuthPrincipal } from "../src/auth/service.js";

const token = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const principal: AuthPrincipal = {
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
};

function fixture(options: { authenticated?: boolean; activeMembership?: boolean; failRoute?: boolean } = {}) {
  const events: Array<{ sql: string; values: unknown[] }> = [];
  let routeCalled = false;
  let transactionOptions: unknown;
  const transaction: TenantTransaction = {
    async $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T> {
      const sql = strings.join("?");
      events.push({ sql, values });
      if (sql.includes('FROM public."Membership"')) {
        return (options.activeMembership === false ? [] : [{ id: principal.membershipId }]) as T;
      }
      return [] as T;
    },
  };
  const database: TenantDatabase = {
    async $transaction<T>(
      callback: (tx: TenantTransaction) => Promise<T>,
      opts?: { maxWait?: number; timeout?: number; isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" },
    ): Promise<T> {
      transactionOptions = opts;
      return callback(transaction);
    },
  };
  const auth = {
    async authenticate(value: string) {
      assert.equal(value, token);
      return options.authenticated === false ? null : principal;
    },
  };
  const handler = createTenantContextMiddleware(auth, database, async (_request, context, tx) => {
    routeCalled = true;
    assert.equal(context.organizationId, principal.organizationId);
    assert.equal(context.userId, principal.userId);
    assert.equal(context.membershipId, principal.membershipId);
    assert.ok(tx);
    if (options.failRoute) throw new Error("route failure");
    return new Response("ok", { status: 200 });
  });
  const request = (cookieHeader?: string, body?: unknown) => new Request("https://api.example.org/api/students", {
    method: "POST",
    headers: {
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { handler, request, events, get routeCalled() { return routeCalled; }, get transactionOptions() { return transactionOptions; } };
}

test("tenant context comes only from authenticated session, never request body", async () => {
  const f = fixture();
  const response = await f.handler(f.request(`__Host-klarysmart_session=${token}`, {
    organizationId: "10000000-0000-4000-8000-000000000099",
  }));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
  assert.equal(f.routeCalled, true);
  assert.equal(f.events.length, 2);
  assert.match(f.events[0].sql, /set_config\('app\.current_organization_id'/);
  assert.ok(f.events[0].values.includes(principal.organizationId));
  assert.ok(f.events[0].values.includes(principal.userId));
  assert.ok(f.events[0].values.includes(principal.membershipId));
  assert.ok(f.events[0].values.includes(principal.sessionId));
  assert.match(f.events[1].sql, /"status" = 'ACTIVE'/);
  assert.equal(f.transactionOptions && (f.transactionOptions as { isolationLevel: string }).isolationLevel, "ReadCommitted");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("missing cookie rejects before auth or database work", async () => {
  const f = fixture();
  const response = await f.handler(f.request());
  assert.equal(response.status, 401);
  assert.equal(f.routeCalled, false);
  assert.equal(f.events.length, 0);
});

test("revoked or invalid session rejects before opening tenant transaction", async () => {
  const f = fixture({ authenticated: false });
  const response = await f.handler(f.request(`__Host-klarysmart_session=${token}`));
  assert.equal(response.status, 401);
  assert.equal(f.routeCalled, false);
  assert.equal(f.events.length, 0);
});

test("membership is rechecked under RLS before route execution", async () => {
  const f = fixture({ activeMembership: false });
  const response = await f.handler(f.request(`__Host-klarysmart_session=${token}`));
  assert.equal(response.status, 401);
  assert.equal(f.routeCalled, false);
  assert.equal(f.events.length, 2);
});

test("route exceptions fail closed and roll back the transaction", async () => {
  const f = fixture({ failRoute: true });
  const response = await f.handler(f.request(`__Host-klarysmart_session=${token}`));
  assert.equal(response.status, 503);
  assert.equal(f.routeCalled, true);
});

test("malformed duplicate cookie is rejected", async () => {
  const f = fixture();
  const response = await f.handler(f.request(
    `__Host-klarysmart_session=${token}; __Host-klarysmart_session=${token}`,
  ));
  assert.equal(response.status, 401);
  assert.equal(f.events.length, 0);
});


test("tenant failures log a safe stage without exposing the raw error message", async () => {
  const f = fixture({ failRoute: true });
  const originalError = console.error;
  const logs: unknown[][] = [];
  console.error = (...args: unknown[]) => { logs.push(args); };
  try {
    const response = await f.handler(f.request(`__Host-klarysmart_session=${token}`));
    assert.equal(response.status, 503);
  } finally {
    console.error = originalError;
  }
  assert.equal(logs.length, 1);
  assert.equal(logs[0][0], "[KlarySmart tenant]");
  assert.deepEqual(logs[0][1], {
    event: "dependency_failure",
    stage: "tenant_transaction",
    errorName: "UnknownError",
  });
  assert.equal(JSON.stringify(logs).includes("route failure"), false);
});
