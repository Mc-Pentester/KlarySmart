import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthHttpHandler, type AuthHttpService } from "../src/auth/http.js";
import { AuthenticationError } from "../src/auth/service.js";

const origin = "https://app.klarysmart.example";
const validToken = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

function fixture() {
  const calls: string[] = [];
  const auth: AuthHttpService = {
    async login(input) {
      calls.push(`login:${input.organizationSlug}`);
      return {
        token: validToken,
        expiresAt: new Date("2026-12-08T12:00:00.000Z"),
        principal: { userId: "user-1", organizationId: "org-1", membershipId: "membership-1" },
      };
    },
    async authenticate(token) {
      calls.push(`authenticate:${token}`);
      return token === validToken
        ? { userId: "user-1", organizationId: "org-1", membershipId: "membership-1", sessionId: "session-1" }
        : null;
    },
    async logout(token) {
      calls.push(`logout:${token}`);
    },
  };
  return { handler: createAuthHttpHandler(auth, { allowedOrigins: [origin] }), calls };
}

function request(path: string, method = "GET", body?: unknown, extraHeaders: Record<string, string> = {}) {
  const headers = new Headers(extraHeaders);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return new Request(`https://api.klarysmart.example${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("login sets a host-only secure HttpOnly cookie and never returns the token", async () => {
  const { handler } = fixture();
  const response = await handler(request("/api/auth/login", "POST", {
    email: "admin@example.ht", organizationSlug: "ecole-demo", password: "a long password",
  }, { Origin: origin }));
  assert.equal(response.status, 200);
  const setCookie = response.headers.get("Set-Cookie") ?? "";
  assert.match(setCookie, /^__Host-klarysmart_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Path=\//);
  assert.doesNotMatch(await response.text(), new RegExp(validToken));
});

test("login rejects missing and untrusted origins before authentication", async () => {
  const { handler, calls } = fixture();
  const body = { email: "admin@example.ht", organizationSlug: "ecole-demo", password: "password" };
  assert.equal((await handler(request("/api/auth/login", "POST", body))).status, 403);
  assert.equal((await handler(request("/api/auth/login", "POST", body, { Origin: "https://evil.example" }))).status, 403);
  assert.deepEqual(calls, []);
});

test("session authenticates only the cookie and returns server-derived tenant context", async () => {
  const { handler, calls } = fixture();
  const response = await handler(request("/api/auth/session", "GET", undefined, {
    Cookie: `__Host-klarysmart_session=${validToken}`,
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    principal: { userId: "user-1", organizationId: "org-1", membershipId: "membership-1" },
  });
  assert.equal(calls[0], `authenticate:${validToken}`);
});

test("session rejects absent cookies", async () => {
  const { handler, calls } = fixture();
  assert.equal((await handler(request("/api/auth/session"))).status, 401);
  assert.deepEqual(calls, []);
});

test("logout checks Origin, revokes the server token and expires the cookie", async () => {
  const { handler, calls } = fixture();
  const denied = await handler(request("/api/auth/logout", "POST", undefined, {
    Origin: "https://evil.example", Cookie: `__Host-klarysmart_session=${validToken}`,
  }));
  assert.equal(denied.status, 403);
  assert.deepEqual(calls, []);

  const response = await handler(request("/api/auth/logout", "POST", undefined, {
    Origin: origin, Cookie: `__Host-klarysmart_session=${validToken}`,
  }));
  assert.equal(response.status, 204);
  assert.match(response.headers.get("Set-Cookie") ?? "", /Max-Age=0/);
  assert.deepEqual(calls, [`logout:${validToken}`]);
});

test("invalid JSON content and oversized bodies are rejected", async () => {
  const { handler } = fixture();
  const wrongType = await handler(new Request("https://api.klarysmart.example/api/auth/login", {
    method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" }, body: "no",
  }));
  assert.equal(wrongType.status, 415);
  const oversized = await handler(new Request("https://api.klarysmart.example/api/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "a".repeat(17000) }),
  }));
  assert.equal(oversized.status, 413);
});

test("authentication failures stay generic at the HTTP boundary", async () => {
  const auth: AuthHttpService = {
    async login() { throw new AuthenticationError(); },
    async authenticate() { return null; },
    async logout() {},
  };
  const handler = createAuthHttpHandler(auth, { allowedOrigins: [origin] });
  const response = await handler(request("/api/auth/login", "POST", {
    email: "unknown@example.ht", organizationSlug: "ecole-demo", password: "wrong",
  }, { Origin: origin }));
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /Identifiants invalides/);
});

test("session rejects ambiguous duplicate session cookies", async () => {
  const { handler, calls } = fixture();
  const response = await handler(request("/api/auth/session", "GET", undefined, {
    Cookie: `__Host-klarysmart_session=${validToken}; __Host-klarysmart_session=${validToken}`,
  }));
  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
});

test("JSON-like but non-JSON media types are rejected", async () => {
  const { handler } = fixture();
  const response = await handler(new Request("https://api.klarysmart.example/api/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/jsonp" },
    body: "{}",
  }));
  assert.equal(response.status, 415);
});
