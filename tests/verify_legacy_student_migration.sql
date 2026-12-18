-- Verify the legacy rows survived both student identifier migrations.
DO $$
DECLARE
  preserved_count INTEGER;
BEGIN
  SELECT count(*) INTO preserved_count
  FROM public."Student"
  WHERE "organizationId" = '10000000-0000-4000-8000-000000000001'
    AND (
      ("id" = '20000000-0000-4000-8000-000000000001' AND "firstName" = 'Jean' AND "lastName" = 'Pierre' AND "status" = 'ACTIVE' AND "syncVersion" = 3)
      OR ("id" = '21000000-0000-4000-8000-000000000002' AND "firstName" = 'Marie' AND "lastName" = 'Charles' AND "status" = 'WITHDRAWN' AND "syncVersion" = 7)
      OR ("id" = '22000000-0000-4000-8000-000000000003' AND "firstName" = 'David' AND "lastName" = 'Joseph' AND "status" = 'GRADUATED' AND "syncVersion" = 2)
    );

  IF preserved_count <> 3 THEN
    RAISE EXCEPTION 'Expected 3 unchanged legacy students, found %', preserved_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."Student"
    WHERE "organizationId" = '10000000-0000-4000-8000-000000000001'
      AND "studentCode" IS DISTINCT FROM public.student_identification_code("id")
  ) THEN
    RAISE EXCEPTION 'A migrated legacy student has an incorrect studentCode';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Student'
      AND column_name = 'admissionNumber'
  ) THEN
    RAISE EXCEPTION 'admissionNumber still exists after the migrations';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."Student"
    GROUP BY "organizationId", "studentCode"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate studentCode detected after legacy migration';
  END IF;
END $$;

-- Simulate a queued legacy CREATE reaching PostgreSQL without studentCode.
-- The database trigger must derive the same stable code from its UUID.
INSERT INTO public."Student"
  ("id", "organizationId", "firstName", "lastName", "status", "syncVersion")
VALUES
  ('23000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', 'Legacy', 'Queued', 'ACTIVE', 1);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."Student"
    WHERE "id" = '23000000-0000-4000-8000-000000000004'
      AND "studentCode" = public.student_identification_code('23000000-0000-4000-8000-000000000004'::UUID)
  ) THEN
    RAISE EXCEPTION 'Legacy CREATE without studentCode was not assigned its canonical code';
  END IF;
END $$;
