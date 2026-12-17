-- Exercise assessment and grade constraints using the real least-privilege runtime role.
BEGIN;

INSERT INTO public."Organization" ("id", "name", "slug", "updatedAt")
VALUES
  ('11000000-0000-4000-8000-000000000001', 'Grades School A', 'grades-school-a', now()),
  ('11000000-0000-4000-8000-000000000002', 'Grades School B', 'grades-school-b', now());

INSERT INTO public."AcademicYear" ("id", "organizationId", "name", "startsOn", "endsOn", "status")
VALUES
  ('12000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', '2026-2027', '2026-09-01', '2027-06-30', 'ACTIVE'),
  ('12000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', '2026-2027', '2026-09-01', '2027-06-30', 'ACTIVE');

INSERT INTO public."SchoolClass" ("id", "organizationId", "academicYearId", "name", "code", "gradeLevel")
VALUES
  ('13000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', 'Sixième A', '6A', '6'),
  ('13000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', '12000000-0000-4000-8000-000000000002', 'Sixième B', '6B', '6');

INSERT INTO public."Subject" ("id", "organizationId", "code", "name")
VALUES
  ('14000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', 'MAT', 'Mathématiques'),
  ('14000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', 'MAT', 'Mathématiques');

INSERT INTO public."ClassSubject" ("organizationId", "schoolClassId", "academicYearId", "subjectId")
VALUES
  ('11000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', '14000000-0000-4000-8000-000000000001'),
  ('11000000-0000-4000-8000-000000000002', '13000000-0000-4000-8000-000000000002', '12000000-0000-4000-8000-000000000002', '14000000-0000-4000-8000-000000000002');

INSERT INTO public."Student" ("id", "organizationId", "studentCode", "firstName", "lastName")
VALUES
  ('15000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', 'KLS-GA001234', 'Élève', 'A'),
  ('15000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', 'KLS-GB001234', 'Élève', 'B');

INSERT INTO public."StudentEnrollment" ("id", "organizationId", "studentId", "academicYearId", "schoolClassId", "status")
VALUES
  ('16000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', '15000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', 'ACTIVE'),
  ('16000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', '15000000-0000-4000-8000-000000000002', '12000000-0000-4000-8000-000000000002', '13000000-0000-4000-8000-000000000002', 'ACTIVE');

INSERT INTO public."Assessment" ("id", "organizationId", "schoolClassId", "academicYearId", "subjectId", "title", "assessmentType", "period", "heldOn", "maxPoints", "coefficient", "createdByUserId")
VALUES
  ('17000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', '14000000-0000-4000-8000-000000000001', 'Contrôle 1', 'TEST', 'T1', '2026-10-10', 10, 1, '30000000-0000-4000-8000-000000000001'),
  ('17000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', '13000000-0000-4000-8000-000000000002', '12000000-0000-4000-8000-000000000002', '14000000-0000-4000-8000-000000000002', 'Contrôle B', 'TEST', 'T1', '2026-10-10', 10, 1, '30000000-0000-4000-8000-000000000001');

INSERT INTO public."Grade" ("id", "organizationId", "assessmentId", "enrollmentId", "schoolClassId", "academicYearId", "points", "recordedByUserId")
VALUES ('18000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', '17000000-0000-4000-8000-000000000001', '16000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', 8, '30000000-0000-4000-8000-000000000001');


INSERT INTO public."ReportCard" ("id","organizationId","enrollmentId","academicYearId","period","snapshot","issuedByUserId")
VALUES ('19000000-0000-4000-8000-000000000002','11000000-0000-4000-8000-000000000002','16000000-0000-4000-8000-000000000002','12000000-0000-4000-8000-000000000002','T1','{"version":1,"overallAverageOn20":14}','30000000-0000-4000-8000-000000000001');

SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id', '11000000-0000-4000-8000-000000000001', true);

DO $tenant_scope$
BEGIN
  IF (SELECT count(*) FROM public."Subject") <> 1
     OR (SELECT count(*) FROM public."ClassSubject") <> 1
     OR (SELECT count(*) FROM public."Assessment") <> 1
     OR (SELECT count(*) FROM public."Grade") <> 1 THEN
    RAISE EXCEPTION 'Grade module RLS exposed another tenant or hid tenant A data';
  END IF;
END
$tenant_scope$;

DO $scope_fk$
BEGIN
  BEGIN
    INSERT INTO public."Grade" ("id", "organizationId", "assessmentId", "enrollmentId", "schoolClassId", "academicYearId", "points", "recordedByUserId")
    VALUES ('18000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', '17000000-0000-4000-8000-000000000001', '16000000-0000-4000-8000-000000000002', '13000000-0000-4000-8000-000000000002', '12000000-0000-4000-8000-000000000002', 5, '30000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Cross-tenant enrollment unexpectedly accepted';
  EXCEPTION WHEN foreign_key_violation OR insufficient_privilege THEN
    NULL;
  END;
END
$scope_fk$;

DO $score_limit$
BEGIN
  BEGIN
    INSERT INTO public."Grade" ("id", "organizationId", "assessmentId", "enrollmentId", "schoolClassId", "academicYearId", "points", "recordedByUserId")
    VALUES ('18000000-0000-4000-8000-000000000003', '11000000-0000-4000-8000-000000000001', '17000000-0000-4000-8000-000000000001', '16000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', 11, '30000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Score above maximum unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END
$score_limit$;

UPDATE public."Assessment"
   SET "status" = 'PUBLISHED',
       "publishedAt" = now(),
       "publishedByUserId" = '30000000-0000-4000-8000-000000000001'
 WHERE "organizationId" = '11000000-0000-4000-8000-000000000001'
   AND "id" = '17000000-0000-4000-8000-000000000001';

DO $published_grade_lock$
BEGIN
  BEGIN
    UPDATE public."Grade" SET "points" = 9
     WHERE "organizationId" = '11000000-0000-4000-8000-000000000001'
       AND "id" = '18000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Published grade unexpectedly changed';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END
$published_grade_lock$;

DO $published_assessment_lock$
BEGIN
  BEGIN
    UPDATE public."Assessment" SET "title" = 'Changed after publication'
     WHERE "organizationId" = '11000000-0000-4000-8000-000000000001'
       AND "id" = '17000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Published assessment unexpectedly changed';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END
$published_assessment_lock$;

ROLLBACK;
