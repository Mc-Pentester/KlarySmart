BEGIN;

-- Add a dedicated student identifier while retaining admissionNumber for
-- legacy clients and queued offline operations during the compatibility period.
ALTER TABLE public."Student"
  ADD COLUMN "studentCode" VARCHAR(12);

-- Keep the database value identical to the deterministic KLS-XXXXXXXX code
-- already displayed by clients for a given immutable student UUID.
CREATE OR REPLACE FUNCTION public.student_identification_code(student_id UUID)
RETURNS VARCHAR(12)
LANGUAGE plpgsql
IMMUTABLE
STRICT
AS $$
DECLARE
  hex_id TEXT := replace(student_id::text, '-', '');
  code_value BIGINT := ('x' || substr(hex_id, 1, 10))::bit(40)::bigint;
  alphabet CONSTANT TEXT := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  suffix TEXT := '';
  position INTEGER;
BEGIN
  FOR position IN 1..8 LOOP
    suffix := substr(alphabet, (code_value % 32)::INTEGER + 1, 1) || suffix;
    code_value := code_value / 32;
  END LOOP;
  RETURN 'KLS-' || suffix;
END;
$$;

UPDATE public."Student"
SET "studentCode" = public.student_identification_code("id");

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public."Student"
    GROUP BY "organizationId", "studentCode"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Student identification code collision detected; migration rolled back without changing student records.';
  END IF;
END $$;

-- Old application instances and already queued offline creates are also
-- covered: inserts that do not yet send studentCode receive the canonical
-- UUID-derived value inside PostgreSQL.
CREATE OR REPLACE FUNCTION public.set_student_identification_code()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."studentCode" IS NULL THEN
    NEW."studentCode" := public.student_identification_code(NEW."id");
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Student_set_studentCode"
BEFORE INSERT ON public."Student"
FOR EACH ROW
EXECUTE FUNCTION public.set_student_identification_code();

CREATE UNIQUE INDEX "Student_organizationId_studentCode_key"
  ON public."Student"("organizationId", "studentCode");

COMMIT;
