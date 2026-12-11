-- Phase 10 reporting queries: compile and execute each aggregate against the migrated PostgreSQL schema.
-- Empty result sets are expected on the CI database; PREPARE/EXECUTE validates real columns, types and joins.
PREPARE report_enrollments(uuid, uuid) AS
  SELECT e."status"::text AS status, COUNT(*)::int AS count
  FROM public."StudentEnrollment" e
  WHERE e."organizationId" = $1 AND ($2 IS NULL OR e."academicYearId" = $2)
  GROUP BY e."status" ORDER BY status;
PREPARE report_classes(uuid, uuid) AS
  SELECT c."id", c."name", c."code",
    COUNT(e."id") FILTER (WHERE e."status" = 'ACTIVE')::int AS "activeStudents", c."capacity"
  FROM public."SchoolClass" c
  LEFT JOIN public."StudentEnrollment" e
    ON e."organizationId" = c."organizationId" AND e."schoolClassId" = c."id"
    AND e."academicYearId" = c."academicYearId"
  WHERE c."organizationId" = $1 AND ($2 IS NULL OR c."academicYearId" = $2)
  GROUP BY c."id" ORDER BY c."name";
PREPARE report_assessments(uuid, uuid) AS
  SELECT a."status"::text AS status, COUNT(DISTINCT a."id")::int AS assessments,
    COUNT(g."id")::int AS grades,
    ROUND(AVG((g."points" / NULLIF(a."maxPoints", 0)) * 20), 2)::text AS "averageOn20"
  FROM public."Assessment" a
  LEFT JOIN public."Grade" g ON g."organizationId" = a."organizationId" AND g."assessmentId" = a."id"
  WHERE a."organizationId" = $1 AND a."status" = 'PUBLISHED'
    AND ($2 IS NULL OR a."academicYearId" = $2)
  GROUP BY a."status";
PREPARE report_payments(uuid, uuid, date, date) AS
  SELECT p."currency", COUNT(*)::int AS count, SUM(p."amount")::text AS total
  FROM public."SchoolPayment" p
  JOIN public."StudentInvoice" i ON i."organizationId" = p."organizationId" AND i."id" = p."invoiceId"
  JOIN public."StudentEnrollment" e ON e."organizationId" = i."organizationId" AND e."id" = i."enrollmentId"
  WHERE p."organizationId" = $1 AND ($2 IS NULL OR e."academicYearId" = $2)
    AND ($3 IS NULL OR p."receivedAt" >= $3)
    AND ($4 IS NULL OR p."receivedAt" < ($4 + 1))
  GROUP BY p."currency" ORDER BY p."currency";
PREPARE report_expenses(uuid, date, date) AS
  SELECT x."currency", x."category", COUNT(*)::int AS count, SUM(x."amount")::text AS total
  FROM public."SchoolExpense" x
  WHERE x."organizationId" = $1
    AND ($2 IS NULL OR x."spentAt" >= $2)
    AND ($3 IS NULL OR x."spentAt" < ($3 + 1))
  GROUP BY x."currency", x."category" ORDER BY x."currency", x."category";
PREPARE report_receivables(uuid, uuid) AS
  SELECT i."currency", COUNT(*)::int AS count,
    SUM(i."amount" - COALESCE(p.paid, 0))::text AS total
  FROM public."StudentInvoice" i
  JOIN public."StudentEnrollment" e ON e."organizationId" = i."organizationId" AND e."id" = i."enrollmentId"
  LEFT JOIN LATERAL (
    SELECT SUM(sp."amount") AS paid FROM public."SchoolPayment" sp
    WHERE sp."organizationId" = i."organizationId" AND sp."invoiceId" = i."id"
  ) p ON true
  WHERE i."organizationId" = $1 AND ($2 IS NULL OR e."academicYearId" = $2)
    AND i."status" <> 'VOID' AND i."amount" > COALESCE(p.paid, 0)
  GROUP BY i."currency" ORDER BY i."currency";
PREPARE report_students(uuid) AS
  SELECT s."status"::text AS status, COUNT(*)::int AS count
  FROM public."Student" s WHERE s."organizationId" = $1
  GROUP BY s."status" ORDER BY status;
PREPARE report_staff(uuid) AS
  SELECT s."status"::text AS status, COUNT(*)::int AS count
  FROM public."StaffMember" s WHERE s."organizationId" = $1
  GROUP BY s."status" ORDER BY status;
PREPARE report_attendance(uuid, date, date, uuid) AS
  SELECT ar."status"::text AS status, COUNT(*)::int AS count
  FROM public."AttendanceRecord" ar
  JOIN public."StudentEnrollment" e
    ON e."organizationId" = ar."organizationId" AND e."id" = ar."enrollmentId"
  WHERE ar."organizationId" = $1
    AND ($2 IS NULL OR ar."attendanceDate" >= $2)
    AND ($3 IS NULL OR ar."attendanceDate" <= $3)
    AND ($4 IS NULL OR e."academicYearId" = $4)
  GROUP BY ar."status" ORDER BY status;

EXECUTE report_enrollments('00000000-0000-4000-8000-000000000001', NULL);
EXECUTE report_classes('00000000-0000-4000-8000-000000000001', NULL);
EXECUTE report_assessments('00000000-0000-4000-8000-000000000001', NULL);
EXECUTE report_payments('00000000-0000-4000-8000-000000000001', NULL, NULL, NULL);
EXECUTE report_expenses('00000000-0000-4000-8000-000000000001', NULL, NULL);
EXECUTE report_receivables('00000000-0000-4000-8000-000000000001', NULL);
EXECUTE report_students('00000000-0000-4000-8000-000000000001');
EXECUTE report_staff('00000000-0000-4000-8000-000000000001');
EXECUTE report_attendance('00000000-0000-4000-8000-000000000001', NULL, NULL, NULL);

DEALLOCATE report_enrollments;
DEALLOCATE report_classes;
DEALLOCATE report_assessments;
DEALLOCATE report_payments;
DEALLOCATE report_expenses;
DEALLOCATE report_receivables;
DEALLOCATE report_students;
DEALLOCATE report_staff;
DEALLOCATE report_attendance;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."Permission" WHERE "key" = 'report.statistics.read') THEN
    RAISE EXCEPTION 'report.statistics.read permission was not installed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."Role" r
    JOIN public."Permission" p ON p."key" = 'report.statistics.read'
    LEFT JOIN public."RolePermission" rp ON rp."roleId" = r."id" AND rp."permissionId" = p."id"
    WHERE r."key" = 'direction' AND rp."roleId" IS NULL
  ) THEN
    RAISE EXCEPTION 'A built-in Direction role is missing report.statistics.read';
  END IF;
END $$;
