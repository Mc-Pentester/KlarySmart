-- Enforce that an enrollment's academic year is the same year as its class.
-- The preflight assertion intentionally fails the migration rather than silently
-- rewriting historical enrollment data if inconsistent rows already exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public."StudentEnrollment" e
    JOIN public."SchoolClass" c
      ON c."organizationId" = e."organizationId"
     AND c."id" = e."schoolClassId"
    WHERE e."academicYearId" <> c."academicYearId"
  ) THEN
    RAISE EXCEPTION 'Cannot enforce enrollment/class academic-year integrity: inconsistent StudentEnrollment rows exist';
  END IF;
END $$;

ALTER TABLE public."SchoolClass"
  ADD CONSTRAINT "SchoolClass_org_id_year_key"
  UNIQUE ("organizationId", "id", "academicYearId");

ALTER TABLE public."StudentEnrollment"
  ADD CONSTRAINT "StudentEnrollment_class_year_fkey"
  FOREIGN KEY ("organizationId", "schoolClassId", "academicYearId")
  REFERENCES public."SchoolClass" ("organizationId", "id", "academicYearId")
  ON DELETE RESTRICT
  ON UPDATE RESTRICT;
