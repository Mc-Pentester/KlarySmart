import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAssessmentGradeOperation } from "../src/sync/assessment-worker.js";
import type { TenantTransaction } from "../src/auth/tenant-context.js";

const organizationId = "10000000-0000-4000-8000-000000000001";
const assessmentId = "60000000-0000-4000-8000-000000000001";
const enrollmentId = "70000000-0000-4000-8000-000000000001";
const actorUserId = "30000000-0000-4000-8000-000000000001";

function fixture(options: { status?: string; version?: number; roster?: string[]; casMiss?: boolean } = {}) {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const tx: TenantTransaction = {
    $queryRaw: async <T>(parts: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
      const query = parts.join("?");
      queries.push(query); values.push(params);
      if (query.includes('FROM public."Assessment"') && query.includes("FOR UPDATE")) {
        return [{ schoolClassId: "80000000-0000-4000-8000-000000000001",
          academicYearId: "90000000-0000-4000-8000-000000000001", maxPoints: 20,
          status: options.status ?? "DRAFT", syncVersion: options.version ?? 3 }] as T;
      }
      if (query.includes('FROM public."StudentEnrollment"')) {
        return (options.roster ?? [enrollmentId]).map(id => ({ id })) as T;
      }
      if (query.includes('UPDATE public."Assessment"')) {
        return (options.casMiss ? [] : [{ syncVersion: 4 }]) as T;
      }
      if (query.includes('INSERT INTO public."Grade"') ||
          query.includes('INSERT INTO public."SyncOperation"') ||
          query.includes('INSERT INTO public."SyncChange"')) return [] as T;
      if (query.includes('FROM public."Assessment"')) {
        return [{
          id: assessmentId, schoolClassId: "80000000-0000-4000-8000-000000000001",
          academicYearId: "90000000-0000-4000-8000-000000000001",
          subjectId: "a0000000-0000-4000-8000-000000000001", title: "Contrôle",
          assessmentType: "TEST", period: "T1", heldOn: "2026-12-01",
          maxPoints: "20.00", coefficient: "1.00", status: "DRAFT", publishedAt: null,
          syncVersion: 4, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
        }] as T;
      }
      if (query.includes('FROM public."Grade"')) return [] as T;
      throw new Error("Unexpected SQL: " + query);
    },
    $executeRaw: async (parts: TemplateStringsArray, ...params: unknown[]): Promise<number> => {
      queries.push(parts.join("?")); values.push(params); return 1;
    },
  };
  return { tx, queries, values };
}

const operation = (payload: unknown = { grades: [{ enrollmentId, points: 17.5, comment: "Bien" }] }) => ({
  id: "50000000-0000-4000-8000-000000000001", organizationId, aggregateId: assessmentId,
  actorUserId, operationKind: "UPDATE" as const, sequence: 4, baseVersion: 3, payload,
});

test("applies a complete draft grade set with compare-and-swap and journals the aggregate", async () => {
  const f = fixture();
  assert.equal(await applyAssessmentGradeOperation(f.tx, operation()), null);
  assert.ok(f.queries.some(query => query.includes('UPDATE public."Assessment"') && query.includes('"syncVersion" = ?')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."Grade"')));
  assert.ok(f.queries.some(query => query.includes('INSERT INTO public."SyncChange"')));
});

test("rejects published assessments and stale aggregate versions", async () => {
  assert.equal(await applyAssessmentGradeOperation(fixture({ status: "PUBLISHED" }).tx, operation()), "ASSESSMENT_ALREADY_PUBLISHED");
  assert.equal(await applyAssessmentGradeOperation(fixture({ version: 2 }).tx, operation()), "ASSESSMENT_VERSION_CONFLICT");
});

test("rejects incomplete or foreign active rosters and invalid marks", async () => {
  assert.equal(await applyAssessmentGradeOperation(fixture({ roster: [] }).tx, operation()), "ASSESSMENT_ROSTER_MISMATCH");
  assert.equal(await applyAssessmentGradeOperation(fixture().tx, operation({ grades: [{ enrollmentId, points: 21 }] })), "GRADE_EXCEEDS_MAX_POINTS");
  assert.equal(await applyAssessmentGradeOperation(fixture().tx, operation({ grades: [{ enrollmentId, points: 17 }, { enrollmentId, points: 18 }] })), "INVALID_ASSESSMENT_GRADE_PAYLOAD");
});

test("rejects assessment creation and deletion through the grade inbox", async () => {
  const f = fixture();
  assert.equal(await applyAssessmentGradeOperation(f.tx, { ...operation(), operationKind: "CREATE" }), "ASSESSMENT_OPERATION_KIND_OR_VERSION_INVALID");
  assert.equal(await applyAssessmentGradeOperation(f.tx, { ...operation(), operationKind: "DELETE" }), "ASSESSMENT_OPERATION_KIND_OR_VERSION_INVALID");
});
