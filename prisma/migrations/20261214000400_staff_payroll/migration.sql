CREATE TYPE public."PayrollRunStatus" AS ENUM ('DRAFT','APPROVED','PAID');
CREATE TABLE public."StaffPayProfile" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),"organizationId" uuid NOT NULL,"staffMemberId" uuid NOT NULL,
 "baseSalary" numeric(14,2) NOT NULL CHECK ("baseSalary">0),"currency" varchar(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
 "effectiveFrom" date NOT NULL,"effectiveTo" date,"createdByUserId" uuid NOT NULL,"createdAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "StaffPayProfile_org_id_key" UNIQUE ("organizationId","id"),
 CONSTRAINT "StaffPayProfile_staff_tenant_fk" FOREIGN KEY ("organizationId","staffMemberId") REFERENCES public."StaffMember"("organizationId","id") ON DELETE RESTRICT,
 CONSTRAINT "StaffPayProfile_dates_check" CHECK ("effectiveTo" IS NULL OR "effectiveTo">="effectiveFrom"),
 CONSTRAINT "StaffPayProfile_staff_currency_start_key" UNIQUE ("organizationId","staffMemberId","currency","effectiveFrom"));
CREATE INDEX "StaffPayProfile_org_staff_effective_idx" ON public."StaffPayProfile"("organizationId","staffMemberId","effectiveFrom","effectiveTo");
CREATE TABLE public."PayrollRuleSet" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),"organizationId" uuid NOT NULL,"name" varchar(100) NOT NULL,
 "currency" varchar(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),"effectiveFrom" date NOT NULL,"effectiveTo" date,
 "employeeDeductions" jsonb NOT NULL,"employerContributions" jsonb NOT NULL DEFAULT '[]'::jsonb,
 "createdByUserId" uuid NOT NULL,"createdAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "PayrollRuleSet_org_id_key" UNIQUE ("organizationId","id"),
 CONSTRAINT "PayrollRuleSet_dates_check" CHECK ("effectiveTo" IS NULL OR "effectiveTo">="effectiveFrom"),
 CONSTRAINT "PayrollRuleSet_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 100),
 CONSTRAINT "PayrollRuleSet_rules_check" CHECK (jsonb_typeof("employeeDeductions")='array' AND jsonb_typeof("employerContributions")='array'),
 CONSTRAINT "PayrollRuleSet_currency_start_key" UNIQUE ("organizationId","currency","effectiveFrom"));
CREATE INDEX "PayrollRuleSet_org_effective_idx" ON public."PayrollRuleSet"("organizationId","currency","effectiveFrom","effectiveTo");
CREATE TABLE public."PayrollRun" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),"organizationId" uuid NOT NULL,"ruleSetId" uuid NOT NULL,
 "periodStart" date NOT NULL,"periodEnd" date NOT NULL,"currency" varchar(3) NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
 "status" public."PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',"totalGross" numeric(16,2) NOT NULL CHECK ("totalGross">=0),
 "totalDeductions" numeric(16,2) NOT NULL CHECK ("totalDeductions">=0),"totalNet" numeric(16,2) NOT NULL CHECK ("totalNet">=0),
 "totalEmployerCost" numeric(16,2) NOT NULL CHECK ("totalEmployerCost">="totalGross"),"createdByUserId" uuid NOT NULL,
 "approvedByUserId" uuid,"paidByUserId" uuid,"createdAt" timestamptz NOT NULL DEFAULT now(),"updatedAt" timestamptz NOT NULL DEFAULT now(),
 "approvedAt" timestamptz,"paidAt" timestamptz,
 CONSTRAINT "PayrollRun_org_id_key" UNIQUE ("organizationId","id"),
 CONSTRAINT "PayrollRun_period_currency_key" UNIQUE ("organizationId","periodStart","currency"),
 CONSTRAINT "PayrollRun_period_check" CHECK ("periodEnd">="periodStart"),
 CONSTRAINT "PayrollRun_approval_check" CHECK (("status"='DRAFT' AND "approvedAt" IS NULL AND "paidAt" IS NULL) OR ("status"='APPROVED' AND "approvedAt" IS NOT NULL AND "paidAt" IS NULL) OR ("status"='PAID' AND "approvedAt" IS NOT NULL AND "paidAt" IS NOT NULL)),
 CONSTRAINT "PayrollRun_rule_tenant_fk" FOREIGN KEY ("organizationId","ruleSetId") REFERENCES public."PayrollRuleSet"("organizationId","id") ON DELETE RESTRICT);
CREATE INDEX "PayrollRun_org_status_period_idx" ON public."PayrollRun"("organizationId","status","periodStart" DESC);
CREATE TABLE public."PayrollLine" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),"organizationId" uuid NOT NULL,"payrollRunId" uuid NOT NULL,"staffMemberId" uuid NOT NULL,
 "employeeNumber" varchar(40) NOT NULL,"employeeName" varchar(201) NOT NULL,"baseSalary" numeric(14,2) NOT NULL CHECK ("baseSalary">0),
 "grossAmount" numeric(14,2) NOT NULL CHECK ("grossAmount">=0),"employeeDeductions" jsonb NOT NULL,
 "netAmount" numeric(14,2) NOT NULL CHECK ("netAmount">=0),"employerContributions" jsonb NOT NULL,
 "employerCost" numeric(14,2) NOT NULL CHECK ("employerCost">="grossAmount"),"createdAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "PayrollLine_org_id_key" UNIQUE ("organizationId","id"),
 CONSTRAINT "PayrollLine_run_staff_key" UNIQUE ("organizationId","payrollRunId","staffMemberId"),
 CONSTRAINT "PayrollLine_run_tenant_fk" FOREIGN KEY ("organizationId","payrollRunId") REFERENCES public."PayrollRun"("organizationId","id") ON DELETE RESTRICT,
 CONSTRAINT "PayrollLine_staff_tenant_fk" FOREIGN KEY ("organizationId","staffMemberId") REFERENCES public."StaffMember"("organizationId","id") ON DELETE RESTRICT,
 CONSTRAINT "PayrollLine_rules_json_check" CHECK (jsonb_typeof("employeeDeductions")='array' AND jsonb_typeof("employerContributions")='array'));
CREATE INDEX "PayrollLine_org_run_idx" ON public."PayrollLine"("organizationId","payrollRunId");
CREATE TABLE public."PayrollHistory" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),"organizationId" uuid NOT NULL,"payrollRunId" uuid NOT NULL,
 "eventType" varchar(20) NOT NULL CHECK ("eventType" IN ('GENERATED','APPROVED','MARKED_PAID')),
 "snapshot" jsonb NOT NULL,"actorUserId" uuid NOT NULL,"createdAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "PayrollHistory_run_tenant_fk" FOREIGN KEY ("organizationId","payrollRunId") REFERENCES public."PayrollRun"("organizationId","id") ON DELETE RESTRICT);
CREATE INDEX "PayrollHistory_org_run_created_idx" ON public."PayrollHistory"("organizationId","payrollRunId","createdAt");
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['StaffPayProfile','PayrollRuleSet','PayrollRun','PayrollLine','PayrollHistory'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY %I ON public.%I USING ("organizationId"=app_current_organization_id()) WITH CHECK ("organizationId"=app_current_organization_id())',t||'_tenant_isolation',t);
END LOOP; END $$;
CREATE OR REPLACE FUNCTION public.guard_payroll_line_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE run_status public."PayrollRunStatus"; org_id uuid; run_id uuid;
BEGIN IF TG_OP='DELETE' THEN org_id:=OLD."organizationId";run_id:=OLD."payrollRunId";ELSE org_id:=NEW."organizationId";run_id:=NEW."payrollRunId";END IF;
SELECT "status" INTO run_status FROM public."PayrollRun" WHERE "organizationId"=org_id AND "id"=run_id;
IF run_status IS DISTINCT FROM 'DRAFT'::public."PayrollRunStatus" THEN RAISE EXCEPTION 'Payroll lines are immutable after approval';END IF;
IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;END $$;
CREATE TRIGGER "PayrollLine_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON public."PayrollLine" FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_line_mutation();
CREATE OR REPLACE FUNCTION public.guard_payroll_run_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NOT ((OLD."status"='DRAFT' AND NEW."status"='APPROVED') OR (OLD."status"='APPROVED' AND NEW."status"='PAID')) THEN RAISE EXCEPTION 'Invalid payroll state transition';END IF;
IF (to_jsonb(NEW)-ARRAY['status','approvedAt','approvedByUserId','paidAt','paidByUserId','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','approvedAt','approvedByUserId','paidAt','paidByUserId','updatedAt']) THEN RAISE EXCEPTION 'Payroll run data is immutable during state transitions';END IF;RETURN NEW;END $$;
CREATE TRIGGER "PayrollRun_transition_guard" BEFORE UPDATE ON public."PayrollRun" FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_run_transition();
REVOKE UPDATE,DELETE ON public."PayrollHistory" FROM klarysmart_runtime;
BEGIN;

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT
  TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission"("id","key","description") VALUES
('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9085','staff.payroll.read','Consulter les rémunérations et bulletins du personnel.'),
('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9086','staff.payroll.profile.manage','Gérer les profils de rémunération.'),
('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9087','staff.payroll.rules.manage','Configurer les règles fiscales et sociales.'),
('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9088','staff.payroll.run','Générer les périodes de paie.'),
('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9089','staff.payroll.approve','Valider et marquer comme réglées les périodes de paie.')
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

COMMIT;
