import assert from "node:assert/strict";
import { test } from "node:test";
import { studentIdentificationCode } from "../src/sync/student-code.js";

test("student identification code is stable, alphanumeric and retains full UUID uniqueness", () => {
  const id = "60000000-0000-4000-8000-000000000001";
  assert.equal(studentIdentificationCode(id), "KLS-60000000000040008000000000000001");
  assert.equal(studentIdentificationCode(id), studentIdentificationCode(id));
  assert.notEqual(studentIdentificationCode(id), studentIdentificationCode("60000000-0000-4000-8000-000000000002"));
});

test("student identification code rejects invalid IDs", () => {
  assert.throws(() => studentIdentificationCode("not-a-uuid"), /Identifiant élève invalide/);
});
