-- Additive monotone versioning for immutable report-card replication.
ALTER TABLE public."ReportCard"
  ADD COLUMN "syncVersion" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "ReportCard_syncVersion_check" CHECK ("syncVersion" >= 1);

CREATE INDEX "ReportCard_organizationId_issuedAt_id_idx"
  ON public."ReportCard" ("organizationId", "issuedAt", "id");
