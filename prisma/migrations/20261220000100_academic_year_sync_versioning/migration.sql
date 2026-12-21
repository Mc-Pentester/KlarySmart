-- Additive academic-year replica metadata. Existing rows remain visible at version 1.
ALTER TABLE public."AcademicYear"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" TIMESTAMP(3);

ALTER TABLE public."AcademicYear"
  ADD CONSTRAINT "AcademicYear_syncVersion_positive" CHECK ("syncVersion" >= 1);

CREATE INDEX "AcademicYear_sync_active_snapshot_idx"
  ON public."AcademicYear" ("organizationId", "updatedAt", "id")
  WHERE "deletedAt" IS NULL;

CREATE INDEX "AcademicYear_sync_tombstone_idx"
  ON public."AcademicYear" ("organizationId", "deletedAt", "id")
  WHERE "deletedAt" IS NOT NULL;
