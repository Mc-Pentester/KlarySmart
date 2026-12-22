-- Additive metadata for safe, tenant-scoped enrollment replication.
BEGIN;
ALTER TABLE public."StudentEnrollment"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD CONSTRAINT "StudentEnrollment_syncVersion_check" CHECK ("syncVersion" >= 1);
CREATE INDEX "StudentEnrollment_organizationId_updatedAt_id_idx"
  ON public."StudentEnrollment" ("organizationId", "updatedAt", "id");
CREATE INDEX "StudentEnrollment_organizationId_deletedAt_id_idx"
  ON public."StudentEnrollment" ("organizationId", "deletedAt", "id");
COMMIT;
