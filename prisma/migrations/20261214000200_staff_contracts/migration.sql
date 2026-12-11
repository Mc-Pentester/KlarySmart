-- Phase 9.2: staff contracts and append-only contract history.
CREATE TYPE public."StaffContractType" AS ENUM ('PERMANENT','FIXED_TERM','TEMPORARY','CONSULTANT','INTERN','OTHER');
CREATE TYPE public."StaffContractStatus" AS ENUM ('DRAFT','ACTIVE','EXPIRED','TERMINATED');

CREATE TABLE public."StaffContract" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "staffMemberId" uuid NOT NULL,
  "contractNumber" varchar(50) NOT NULL,
  "contractType" public."StaffContractType" NOT NULL,
  "status" public."StaffContractStatus" NOT NULL DEFAULT 'DRAFT',
  "startDate" date NOT NULL,
  "endDate" date,
  "renewalDate" date,
  "signedAt" date,
  "notes" varchar(4000),
  "createdByUserId" uuid NOT NULL,
  "updatedByUserId" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "StaffContract_org_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "StaffContract_org_number_key" UNIQUE ("organizationId","contractNumber"),
  CONSTRAINT "StaffContract_staff_tenant_fk" FOREIGN KEY ("organizationId","staffMemberId")
    REFERENCES public."StaffMember"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "StaffContract_dates_check" CHECK ("endDate" IS NULL OR "endDate" >= "startDate"),
  CONSTRAINT "StaffContract_renewal_check" CHECK ("renewalDate" IS NULL OR "renewalDate" >= "startDate"),
  CONSTRAINT "StaffContract_notes_check" CHECK ("notes" IS NULL OR length("notes") <= 4000)
);
CREATE INDEX "StaffContract_org_staff_status_idx" ON public."StaffContract"("organizationId","staffMemberId","status");
CREATE INDEX "StaffContract_org_dates_idx" ON public."StaffContract"("organizationId","startDate","endDate");

CREATE TABLE public."StaffContractHistory" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "contractId" uuid NOT NULL,
  "eventType" varchar(24) NOT NULL CHECK ("eventType" IN ('CREATED','UPDATED','STATUS_CHANGED')),
  "snapshot" jsonb NOT NULL,
  "actorUserId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "StaffContractHistory_contract_fk" FOREIGN KEY ("organizationId","contractId")
    REFERENCES public."StaffContract"("organizationId","id") ON DELETE RESTRICT
);
CREATE INDEX "StaffContractHistory_org_contract_created_idx"
  ON public."StaffContractHistory"("organizationId","contractId","createdAt");

ALTER TABLE public."StaffContract" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffContract" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StaffContract_tenant_isolation" ON public."StaffContract"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

ALTER TABLE public."StaffContractHistory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffContractHistory" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StaffContractHistory_tenant_isolation" ON public."StaffContractHistory"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

-- Contract history is append-only for the runtime application role.
REVOKE UPDATE, DELETE ON TABLE public."StaffContractHistory" FROM klarysmart_runtime;

INSERT INTO public."Permission" ("id","key","description") VALUES
 ('61000000-0000-4000-8000-000000000079','staff.contract.read','Consulter les contrats et leur historique.'),
 ('61000000-0000-4000-8000-000000000080','staff.contract.create','Créer les contrats du personnel.'),
 ('61000000-0000-4000-8000-000000000081','staff.contract.update','Modifier les contrats et leur statut.')
ON CONFLICT ("key") DO NOTHING;
