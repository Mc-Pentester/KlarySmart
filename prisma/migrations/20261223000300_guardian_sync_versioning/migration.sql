BEGIN;

ALTER TABLE public."Guardian"
  ADD COLUMN "syncVersion" integer NOT NULL DEFAULT 1;

ALTER TABLE public."StudentGuardian"
  ADD COLUMN "syncVersion" integer NOT NULL DEFAULT 1,
  ADD COLUMN "updatedAt" timestamp(3) without time zone NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "Guardian_organizationId_updatedAt_id_idx"
  ON public."Guardian"("organizationId", "updatedAt", "id");

CREATE INDEX "StudentGuardian_organizationId_updatedAt_studentId_guardianId_idx"
  ON public."StudentGuardian"("organizationId", "updatedAt", "studentId", "guardianId");

COMMIT;
