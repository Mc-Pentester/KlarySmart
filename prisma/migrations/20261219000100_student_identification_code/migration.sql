-- Add a dedicated, stable student identification code without changing
-- admissionNumber. Existing records receive a unique code before NOT NULL
-- and the tenant-scoped unique index are enforced.
ALTER TABLE public."Student"
  ADD COLUMN "studentCode" VARCHAR(12);

DO $$
DECLARE
  student RECORD;
  alphabet CONSTANT TEXT := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  candidate TEXT;
  suffix TEXT;
  position INTEGER;
BEGIN
  FOR student IN
    SELECT "id", "organizationId"
    FROM public."Student"
    ORDER BY "organizationId", "id"
  LOOP
    LOOP
      suffix := '';
      FOR position IN 1..8 LOOP
        suffix := suffix || substr(alphabet, floor(random() * 32)::INTEGER + 1, 1);
      END LOOP;
      candidate := 'KLS-' || suffix;

      EXIT WHEN NOT EXISTS (
        SELECT 1
        FROM public."Student" existing
        WHERE existing."organizationId" = student."organizationId"
          AND existing."studentCode" = candidate
      );
    END LOOP;

    UPDATE public."Student"
    SET "studentCode" = candidate
    WHERE "id" = student."id"
      AND "organizationId" = student."organizationId";
  END LOOP;
END $$;

ALTER TABLE public."Student"
  ALTER COLUMN "studentCode" SET NOT NULL;

CREATE UNIQUE INDEX "Student_organizationId_studentCode_key"
  ON public."Student"("organizationId", "studentCode");
