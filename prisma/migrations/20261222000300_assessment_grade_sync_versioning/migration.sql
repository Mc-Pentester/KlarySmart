-- Additive versioning for offline assessment/grade replication.
ALTER TABLE public."Assessment"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "Assessment_syncVersion_check" CHECK ("syncVersion" >= 1);

ALTER TABLE public."Grade"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "Grade_syncVersion_check" CHECK ("syncVersion" >= 1);

CREATE INDEX "Assessment_organizationId_updatedAt_id_idx"
  ON public."Assessment" ("organizationId", "updatedAt", "id");
CREATE INDEX "Grade_organizationId_assessmentId_syncVersion_idx"
  ON public."Grade" ("organizationId", "assessmentId", "syncVersion");
