-- Phase 1: durable campus versions and soft-deletion markers.
-- Existing campus identifiers and relationships remain unchanged.
ALTER TABLE public."Campus"
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" TIMESTAMP(3);

ALTER TABLE public."Campus"
  ADD CONSTRAINT "Campus_syncVersion_positive" CHECK ("syncVersion" >= 1);

CREATE INDEX "Campus_sync_active_snapshot_idx"
  ON public."Campus" ("organizationId", "updatedAt", "id")
  WHERE "deletedAt" IS NULL;

CREATE INDEX "Campus_sync_tombstone_idx"
  ON public."Campus" ("organizationId", "deletedAt", "id")
  WHERE "deletedAt" IS NOT NULL;
