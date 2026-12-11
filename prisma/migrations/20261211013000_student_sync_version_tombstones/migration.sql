-- Phase 12: durable per-student versioning and deletion markers.
-- Additive only: existing student rows start at version 1 and remain visible.
ALTER TABLE public."Student"
  ADD COLUMN "syncVersion" integer NOT NULL DEFAULT 1,
  ADD COLUMN "deletedAt" timestamptz;

ALTER TABLE public."Student"
  ADD CONSTRAINT "Student_syncVersion_positive"
  CHECK ("syncVersion" >= 1);

CREATE INDEX "Student_sync_active_snapshot_idx"
  ON public."Student" ("organizationId", "updatedAt", "id")
  WHERE "deletedAt" IS NULL;

CREATE INDEX "Student_sync_tombstone_idx"
  ON public."Student" ("organizationId", "deletedAt", "id")
  WHERE "deletedAt" IS NOT NULL;
