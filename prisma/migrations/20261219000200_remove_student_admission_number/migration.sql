BEGIN;

-- studentCode has been backfilled and protected by a tenant-scoped unique index
-- in the preceding migration. The trigger continues to fill it for legacy
-- offline CREATE payloads after the worker translates their UUID to KLS code.
ALTER TABLE public."Student"
  ALTER COLUMN "studentCode" SET NOT NULL;

ALTER TABLE public."Student"
  DROP CONSTRAINT IF EXISTS "Student_organizationId_admissionNumber_key";

DROP INDEX IF EXISTS public."Student_organizationId_admissionNumber_key";

ALTER TABLE public."Student"
  DROP COLUMN IF EXISTS "admissionNumber";

COMMIT;
