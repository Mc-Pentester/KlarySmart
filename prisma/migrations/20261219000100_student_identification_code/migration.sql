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
  first_five_bytes BYTEA := decode(substr(hex_id, 1, 10), 'hex');
  code_value BIGINT;
  alphabet CONSTANT TEXT := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  suffix TEXT := '';
  position INTEGER;
BEGIN
  code_value := (get_byte(first_five_bytes, 0)::bigint << 32)
    | (get_byte(first_five_bytes, 1)::bigint << 24)
    | (get_byte(first_five_bytes, 2)::bigint << 16)
    | (get_byte(first_five_bytes, 3)::bigint << 8)
    | get_byte(first_five_bytes, 4)::bigint;
  FOR position IN 1..8 LOOP
    suffix := substr(alphabet, (code_value % 32)::INTEGER + 1, 1) || suffix;
    code_value := code_value / 32;
  END LOOP;
  RETURN 'KLS-' || suffix;
END;
$$;

-- The migrator is deliberately NOBYPASSRLS. Temporarily delegate only the
-- Student backfill/check to the existing NOLOGIN BYPASSRLS role. This role is
-- SETtable only by the migrator; application roles are explicitly excluded by
-- scripts/postgres/provision-migration-roles.sql. RLS remains enabled and forced.
GRANT SELECT, UPDATE ON TABLE public."Student" TO klarysmart_auth_definer;
SET LOCAL ROLE klarysmart_auth_definer;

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

RESET ROLE;
REVOKE SELECT, UPDATE ON TABLE public."Student" FROM klarysmart_auth_definer;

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
