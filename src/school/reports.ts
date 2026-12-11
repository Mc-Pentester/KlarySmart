import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate = (value: string | null) => {
  if (value === null) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" },
});

const academicYears: TenantRoute = async (_request, context, tx) => {
  const rows = await tx.$queryRaw<Array<{ id: string; name: string; startsOn: Date | string; endsOn: Date | string; status: string }>>`
    SELECT "id", "name", "startsOn", "endsOn", "status"::text AS "status"
    FROM public."AcademicYear"
    WHERE "organizationId" = ${context.organizationId}::uuid
    ORDER BY "startsOn" DESC, "name" DESC
  `;
  return json(200, { academicYears: rows });
};

const dashboard: TenantRoute = async (request, context, tx) => {
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  const yearId = params.get("academicYearId");
  if (!validDate(from) || !validDate(to) || (from && to && from > to) || (yearId !== null && !UUID.test(yearId))) {
    return json(400, { error: "Filtres de rapport invalides." });
  }
  if (yearId) {
    const year = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM public."AcademicYear"
      WHERE "organizationId" = ${context.organizationId}::uuid AND "id" = ${yearId}::uuid
    `;
    if (!year.length) return json(404, { error: "Année scolaire introuvable." });
  }
  const organizationId = context.organizationId;
  const [enrollments, classes, academicPerformance, payments, expenses, receivables, students, staff, attendance] = await Promise.all([
    tx.$queryRaw<unknown[]>`
      SELECT e."status"::text AS status, COUNT(*)::int AS count
      FROM public."StudentEnrollment" e
      WHERE e."organizationId" = ${organizationId}::uuid
        AND (${yearId}::uuid IS NULL OR e."academicYearId" = ${yearId}::uuid)
      GROUP BY e."status" ORDER BY status
    `,
    tx.$queryRaw<unknown[]>`
      SELECT c."id", c."name", c."code",
        COUNT(e."id") FILTER (WHERE e."status" = 'ACTIVE')::int AS "activeStudents", c."capacity"
      FROM public."SchoolClass" c
      LEFT JOIN public."StudentEnrollment" e
        ON e."organizationId" = c."organizationId" AND e."schoolClassId" = c."id"
        AND e."academicYearId" = c."academicYearId"
      WHERE c."organizationId" = ${organizationId}::uuid
        AND (${yearId}::uuid IS NULL OR c."academicYearId" = ${yearId}::uuid)
      GROUP BY c."id" ORDER BY c."name"
    `,
    tx.$queryRaw<unknown[]>`
      SELECT a."status"::text AS status, COUNT(DISTINCT a."id")::int AS assessments,
        COUNT(g."id")::int AS grades,
        ROUND(AVG((g."points" / NULLIF(a."maxPoints", 0)) * 20), 2)::text AS "averageOn20"
      FROM public."Assessment" a
      LEFT JOIN public."Grade" g ON g."organizationId" = a."organizationId" AND g."assessmentId" = a."id"
      WHERE a."organizationId" = ${organizationId}::uuid AND a."status" = 'PUBLISHED'
        AND (${yearId}::uuid IS NULL OR a."academicYearId" = ${yearId}::uuid)
      GROUP BY a."status"
    `,
    tx.$queryRaw<unknown[]>`
      SELECT p."currency", COUNT(*)::int AS count, SUM(p."amount")::text AS total
      FROM public."SchoolPayment" p
      JOIN public."StudentInvoice" i ON i."organizationId" = p."organizationId" AND i."id" = p."invoiceId"
      JOIN public."StudentEnrollment" e ON e."organizationId" = i."organizationId" AND e."id" = i."enrollmentId"
      WHERE p."organizationId" = ${organizationId}::uuid
        AND (${yearId}::uuid IS NULL OR e."academicYearId" = ${yearId}::uuid)
        AND (${from}::date IS NULL OR p."receivedAt" >= ${from}::date)
        AND (${to}::date IS NULL OR p."receivedAt" < (${to}::date + 1))
      GROUP BY p."currency" ORDER BY p."currency"
    `,
    tx.$queryRaw<unknown[]>`
      SELECT x."currency", x."category", COUNT(*)::int AS count, SUM(x."amount")::text AS total
      FROM public."SchoolExpense" x
      WHERE x."organizationId" = ${organizationId}::uuid
        AND (${from}::date IS NULL OR x."spentAt" >= ${from}::date)
        AND (${to}::date IS NULL OR x."spentAt" < (${to}::date + 1))
      GROUP BY x."currency", x."category" ORDER BY x."currency", x."category"
    `,
    tx.$queryRaw<unknown[]>`
      SELECT i."currency", COUNT(*)::int AS count,
        SUM(i."amount" - COALESCE(p.paid, 0))::text AS total
      FROM public."StudentInvoice" i
      JOIN public."StudentEnrollment" e ON e."organizationId" = i."organizationId" AND e."id" = i."enrollmentId"
      LEFT JOIN LATERAL (
        SELECT SUM(sp."amount") AS paid FROM public."SchoolPayment" sp
        WHERE sp."organizationId" = i."organizationId" AND sp."invoiceId" = i."id"
      ) p ON true
      WHERE i."organizationId" = ${organizationId}::uuid
        AND (${yearId}::uuid IS NULL OR e."academicYearId" = ${yearId}::uuid)
        AND i."status" <> 'VOID' AND i."amount" > COALESCE(p.paid, 0)
      GROUP BY i."currency" ORDER BY i."currency"
    `,
    tx.$queryRaw<unknown[]>`
      SELECT s."status"::text AS status, COUNT(*)::int AS count
      FROM public."Student" s WHERE s."organizationId" = ${organizationId}::uuid
      GROUP BY s."status" ORDER BY status
    `,
    tx.$queryRaw<unknown[]>`
      SELECT s."status"::text AS status, COUNT(*)::int AS count
      FROM public."StaffMember" s WHERE s."organizationId" = ${organizationId}::uuid
      GROUP BY s."status" ORDER BY status
    `,
    tx.$queryRaw<unknown[]>`
      SELECT ar."status"::text AS status, COUNT(*)::int AS count
      FROM public."AttendanceRecord" ar
      JOIN public."StudentEnrollment" e
        ON e."organizationId" = ar."organizationId" AND e."id" = ar."enrollmentId"
      WHERE ar."organizationId" = ${organizationId}::uuid
        AND (${from}::date IS NULL OR ar."attendanceDate" >= ${from}::date)
        AND (${to}::date IS NULL OR ar."attendanceDate" <= ${to}::date)
        AND (${yearId}::uuid IS NULL OR e."academicYearId" = ${yearId}::uuid)
      GROUP BY ar."status" ORDER BY status
    `,
  ]);
  return json(200, {
    filters: { from, to, academicYearId: yearId },
    generatedAt: new Date().toISOString(),
    academic: { enrollments, classes, publishedAssessments: academicPerformance },
    financial: { payments, expenses, receivables },
    administrative: { students, staff, attendance },
  });
};

export function createReportStatisticsHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  const protect = (route: TenantRoute) =>
    createTenantContextMiddleware(auth, database, requirePermissions(["report.statistics.read"], route));
  return { academicYears: protect(academicYears), dashboard: protect(dashboard) };
}
