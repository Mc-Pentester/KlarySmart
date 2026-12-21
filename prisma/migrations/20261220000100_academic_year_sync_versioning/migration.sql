-- Additive academic-year replica metadata. Existing rows remain visible at version 1.
ALTER TABLE public."AcademicYear"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" TIMESTAMP(3);

ALTER TABLE public."AcademicYear"
  ADD CONSTRAINT "AcademicYear_syncVersion_positive" CHECK ("syncVersion" >= 1);

-- Keep the Prisma-declared index in sync with the schema (Prisma cannot model partial indexes).
CREATE INDEX "AcademicYear_organizationId_updatedAt_id_idx"
  ON public."AcademicYear" ("organizationId", "updatedAt", "id");

CREATE INDEX "AcademicYear_sync_tombstone_idx"
  ON public."AcademicYear" ("organizationId", "deletedAt", "id")
  WHERE "deletedAt" IS NOT NULL;
