-- Supports the stable keyset order used by offline report-card snapshot pages.
CREATE INDEX "ReportCard_org_issuedAt_id_idx"
ON public."ReportCard" ("organizationId", "issuedAt" DESC, "id" ASC);
