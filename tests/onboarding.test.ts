import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { createInitialSchoolOnboardingHandler } from "../src/school/onboarding-http.js";

const origin = "https://school.klarysmart.example";
const setupToken = "initial-setup-token-with-at-least-32-characters";

function fixture(claimed = true) {
  const statements: string[] = [];
  const database = {
    async $transaction(callback: (tx: unknown) => Promise<unknown>) {
      return callback({
        async $executeRawUnsafe(sql: string) { statements.push(sql); return 0; },
        async $executeRaw(strings: TemplateStringsArray) { statements.push(strings.join(" ")); return 1; },
        async $queryRaw(strings: TemplateStringsArray) {
          const sql = strings.join(" ");
          statements.push(sql);
          if (sql.includes("onboarding_claim_initial_setup")) return [{ claimed }];
          return [];
        },
      });
    },
  } as unknown as PrismaClient;
  return {
    handler: createInitialSchoolOnboardingHandler(database, setupToken),
    statements,
  };
}

function request(body: unknown, requestOrigin = origin) {
  return new Request("https://school.klarysmart.example/api/onboarding/initial-school", {
    method: "POST",
    headers: { Origin: requestOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const validInput = {
  setupToken,
  organizationName: "École Lumière",
  organizationSlug: "ecole-lumiere",
  administratorName: "Direction",
  administratorEmail: "direction@example.ht",
  password: "a-strong-password-2026",
};

test("initial school provisioning requires the exact same origin", async () => {
  const f = fixture();
  const response = await f.handler(request(validInput, "https://attacker.example"));
  assert.equal(response.status, 403);
  assert.deepEqual(f.statements, []);
});

test("initial school provisioning rejects an invalid setup token before database access", async () => {
  const f = fixture();
  const response = await f.handler(request({ ...validInput, setupToken: "wrong-token-that-is-long-enough-to-test" }));
  assert.equal(response.status, 403);
  assert.deepEqual(f.statements, []);
});

test("initial school provisioning is atomic and creates a dedicated active administrator", async () => {
  const f = fixture();
  const response = await f.handler(request(validInput));
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json().then((value: any) => value.administrator), {
    email: "direction@example.ht",
  });
  assert.ok(f.statements.includes("SET LOCAL ROLE klarysmart_provisioner"));
  assert.ok(f.statements.some((sql) => sql.includes("pg_advisory_xact_lock")));
  assert.ok(f.statements.some((sql) => sql.includes("onboarding_claim_initial_setup")));
  assert.ok(f.statements.some((sql) => sql.includes('INSERT INTO public."Organization"')));
  assert.ok(f.statements.some((sql) => sql.includes('INSERT INTO public."User"')));
  assert.ok(f.statements.some((sql) => sql.includes('INSERT INTO public."Membership"')));
  assert.ok(f.statements.some((sql) => sql.includes('INSERT INTO public."AuthCredential"')));
  assert.equal(f.statements.length, 8);
});

test("initial school provisioning cannot be claimed after the first organization exists", async () => {
  const f = fixture(false);
  const response = await f.handler(request(validInput));
  assert.equal(response.status, 409);
  assert.equal(f.statements.some((sql) => sql.includes('INSERT INTO public."Organization"')), false);
});

test("initial school provisioning enforces a strong password and a valid slug", async () => {
  const f = fixture();
  const response = await f.handler(request({ ...validInput, password: "short", organizationSlug: "Bad Slug" }));
  assert.equal(response.status, 400);
  assert.deepEqual(f.statements, []);
});
