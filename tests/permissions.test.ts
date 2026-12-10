import assert from "node:assert/strict";
import { test } from "node:test";
import { PermissionConfigurationError, requirePermissions } from "../src/auth/permissions.js";
import type { TenantRequestContext, TenantRoute, TenantTransaction } from "../src/auth/tenant-context.js";

const context: TenantRequestContext = Object.freeze({
  userId: "30000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  membershipId: "40000000-0000-4000-8000-000000000001",
  sessionId: "90000000-0000-4000-8000-000000000001",
});

function fixture(grantedCount: number, failQuery = false) {
  let routeCalled = false;
  let capturedValues: unknown[] = [];
  const tx: TenantTransaction = {
    async $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T> {
      capturedValues = values;
      assert.match(strings.join("?"), /MembershipRole/);
      assert.match(strings.join("?"), /RolePermission/);
      assert.match(strings.join("?"), /ANY\(\?::text\[\]\)/);
      if (failQuery) throw new Error("database unavailable");
      return [{ grantedCount }] as T;
    },
  };
  const route: TenantRoute = async () => {
    routeCalled = true;
    return new Response("allowed", { status: 200 });
  };
  return {
    guard: requirePermissions(["student.read", "student.update"], route),
    tx,
    get routeCalled() { return routeCalled; },
    get values() { return capturedValues; },
  };
}

test("central guard requires every requested permission from persisted tenant roles", async () => {
  const f = fixture(2);
  const response = await f.guard(new Request("https://example.test"), context, f.tx);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "allowed");
  assert.equal(f.routeCalled, true);
  assert.ok(f.values.includes(context.organizationId));
  assert.ok(f.values.includes(context.membershipId));
  assert.ok(f.values.some((value) => Array.isArray(value) && value.includes("student.read")));
});

test("missing one required permission denies route execution", async () => {
  const f = fixture(1);
  const response = await f.guard(new Request("https://example.test"), context, f.tx);
  assert.equal(response.status, 403);
  assert.equal(f.routeCalled, false);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("authorization database failure fails closed", async () => {
  const f = fixture(0, true);
  const response = await f.guard(new Request("https://example.test"), context, f.tx);
  assert.equal(response.status, 503);
  assert.equal(f.routeCalled, false);
});

test("invalid or empty permission declarations are rejected at startup", () => {
  const route: TenantRoute = async () => new Response("ok");
  assert.throws(() => requirePermissions([], route), PermissionConfigurationError);
  assert.throws(() => requirePermissions(["*"], route), PermissionConfigurationError);
});

test("route failures propagate so the outer tenant transaction can roll back", async () => {
  const tx: TenantTransaction = {
    async $queryRaw<T>(): Promise<T> {
      return [{ grantedCount: 1 }] as T;
    },
  };
  const guard = requirePermissions(["student.read"], async () => {
    throw new Error("route failed");
  });
  await assert.rejects(() => guard(new Request("https://example.test"), context, tx), /route failed/);
});


test("notification inbox and read actions require their dedicated permissions", async () => {
  for (const permission of ["notification.read", "notification.update"]) {
    let granted: unknown[] = [];
    let invoked = false;
    const tx: TenantTransaction = {
      async $queryRaw<T>(_strings: TemplateStringsArray, ...values: unknown[]): Promise<T> {
        granted = values;
        return [{ grantedCount: 1 }] as T;
      },
    };
    const guarded = requirePermissions([permission], async () => {
      invoked = true;
      return new Response("allowed", { status: 200 });
    });
    const response = await guarded(new Request("https://example.test"), context, tx);
    assert.equal(response.status, 200);
    assert.equal(invoked, true);
    assert.ok(granted.some((value) => Array.isArray(value) && value.includes(permission)));
  }
});
