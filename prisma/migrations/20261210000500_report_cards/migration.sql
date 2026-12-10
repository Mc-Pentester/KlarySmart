ALTER TABLE public."StudentEnrollment" ADD CONSTRAINT "StudentEnrollment_organizationId_id_academicYearId_key" UNIQUE ("organizationId", "id", "academicYearId");

CREATE TYPE public."ReportCardStatus" AS ENUM ('ISSUED', 'VOIDED');

CREATE TABLE public."ReportCard" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "enrollmentId" uuid NOT NULL,
  "academicYearId" uuid NOT NULL,
  "period" varchar(40) NOT NULL,
  "status" public."ReportCardStatus" NOT NULL DEFAULT 'ISSUED',
  "snapshot" jsonb NOT NULL,
  "issuedByUserId" uuid NOT NULL,
  "issuedAt" timestamptz NOT NULL DEFAULT now(),
  "voidedAt" timestamptz,
  "voidReason" varchar(500),
  CONSTRAINT "ReportCard_tenant_id_key" UNIQUE ("organizationId", "id"),
  CONSTRAINT "ReportCard_enrollment_period_key" UNIQUE ("organizationId", "enrollmentId", "academicYearId", "period"),
  CONSTRAINT "ReportCard_enrollment_fkey" FOREIGN KEY ("organizationId", "enrollmentId", "academicYearId")
    REFERENCES public."StudentEnrollment"("organizationId", "id", "academicYearId") ON DELETE RESTRICT,
  CONSTRAINT "ReportCard_organization_fkey" FOREIGN KEY ("organizationId")
    REFERENCES public."Organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "ReportCard_period_check" CHECK (length(trim("period")) BETWEEN 1 AND 40),
  CONSTRAINT "ReportCard_snapshot_object_check" CHECK (jsonb_typeof("snapshot") = 'object'),
  CONSTRAINT "ReportCard_void_state_check" CHECK (
    ("status" = 'ISSUED' AND "voidedAt" IS NULL AND "voidReason" IS NULL)
    OR ("status" = 'VOIDED' AND "voidedAt" IS NOT NULL AND length(trim("voidReason")) > 0)
  )
);
CREATE INDEX "ReportCard_tenant_year_period_idx"
  ON public."ReportCard" ("organizationId", "academicYearId", "period", "status");

ALTER TABLE public."ReportCard" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ReportCard" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ReportCard_tenant_isolation" ON public."ReportCard"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

CREATE OR REPLACE FUNCTION public.prevent_report_card_snapshot_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Issued report cards cannot be deleted';
  END IF;
  IF OLD."snapshot" IS DISTINCT FROM NEW."snapshot"
     OR OLD."organizationId" IS DISTINCT FROM NEW."organizationId"
     OR OLD."enrollmentId" IS DISTINCT FROM NEW."enrollmentId"
     OR OLD."academicYearId" IS DISTINCT FROM NEW."academicYearId"
     OR OLD."period" IS DISTINCT FROM NEW."period"
     OR OLD."issuedByUserId" IS DISTINCT FROM NEW."issuedByUserId"
     OR OLD."issuedAt" IS DISTINCT FROM NEW."issuedAt" THEN
    RAISE EXCEPTION 'Issued report card content is immutable';
  END IF;
  IF OLD."status" = 'VOIDED' AND NEW."status" <> 'VOIDED' THEN
    RAISE EXCEPTION 'Voided report cards cannot be reissued';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ReportCard_snapshot_immutable"
  BEFORE UPDATE OR DELETE ON public."ReportCard"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_report_card_snapshot_mutation();
