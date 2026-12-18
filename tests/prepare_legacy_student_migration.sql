-- Recreate the pre-studentCode Student shape in the isolated CI database.
-- Only the two latest student-identifier migrations are rolled back here.
BEGIN;

DROP INDEX IF EXISTS public."Student_organizationId_studentCode_key";
DROP TRIGGER IF EXISTS "Student_set_studentCode" ON public."Student";
DROP FUNCTION IF EXISTS public.set_student_identification_code();
DROP FUNCTION IF EXISTS public.student_identification_code(UUID);

ALTER TABLE public."Student" DROP COLUMN IF EXISTS "studentCode";
ALTER TABLE public."Student" ADD COLUMN "admissionNumber" VARCHAR(40);
ALTER TABLE public."Student"
  ADD CONSTRAINT "Student_organizationId_admissionNumber_key"
  UNIQUE ("organizationId", "admissionNumber");

DELETE FROM public."_prisma_migrations"
WHERE migration_name IN (
  '20261219000100_student_identification_code',
  '20261219000200_remove_student_admission_number'
);

INSERT INTO public."Organization"
  ("id", "name", "slug", "countryCode", "currency", "timezone", "updatedAt")
VALUES
  ('10000000-0000-4000-8000-000000000001', 'Migration fixture school', 'migration-fixture-school', 'HT', 'HTG', 'America/Port-au-Prince', NOW());

INSERT INTO public."Student"
  ("id", "organizationId", "admissionNumber", "firstName", "lastName", "status", "syncVersion")
VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'LEGACY-001', 'Jean', 'Pierre', 'ACTIVE', 3),
  ('21000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'LEGACY-002', 'Marie', 'Charles', 'WITHDRAWN', 7),
  ('22000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'LEGACY-003', 'David', 'Joseph', 'GRADUATED', 2);

COMMIT;
