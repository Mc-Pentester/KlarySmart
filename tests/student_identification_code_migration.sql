DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Student'
      AND column_name = 'studentCode' AND is_nullable = 'NO'
  ) THEN
    RAISE EXCEPTION 'studentCode must exist and be NOT NULL after migrations';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Student'
      AND column_name = 'admissionNumber'
  ) THEN
    RAISE EXCEPTION 'admissionNumber must be removed after migrations';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."Student"
    WHERE "studentCode" IS DISTINCT FROM public.student_identification_code("id")
  ) THEN
    RAISE EXCEPTION 'A studentCode differs from the deterministic UUID-derived code';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."Student"
    GROUP BY "organizationId", "studentCode"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate studentCode detected within an organization';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'Student_organizationId_studentCode_key'
  ) THEN
    RAISE EXCEPTION 'Tenant-scoped unique studentCode index is missing';
  END IF;
END $$;
