import assert from "node:assert/strict";
import { test } from "node:test";
import { studentIdentificationCode } from "../src/sync/student-code.js";

test("student identification code is stable and uses eight unambiguous characters", () => {
  const id = "60000000-0000-4000-8000-000000000001";
  const code = studentIdentificationCode(id);
  assert.match(code, /^KLS-[23456789A-HJ-NP-Z]{8}$/);
  assert.equal(code, studentIdentificationCode(id));
  assert.notEqual(code, studentIdentificationCode("70000000-0000-4000-8000-000000000001"));
});

test("student identification code rejects invalid IDs", () => {
  assert.throws(() => studentIdentificationCode("not-a-uuid"), /Identifiant élève invalide/);
});
