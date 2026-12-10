CREATE TYPE public."StaffStatus" AS ENUM ('ACTIVE','ON_LEAVE','INACTIVE','TERMINATED');

CREATE TABLE public."StaffMember" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL REFERENCES public."Organization"("id") ON DELETE CASCADE,
  "campusId" uuid,
  "employeeNumber" varchar(40) NOT NULL,
  "firstName" varchar(100) NOT NULL,
  "lastName" varchar(100) NOT NULL,
  "email" varchar(254),
  "phone" varchar(30),
  "position" varchar(120) NOT NULL,
  "department" varchar(120),
  "hireDate" date,
  "status" public."StaffStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "StaffMember_org_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "StaffMember_org_employee_number_key" UNIQUE ("organizationId","employeeNumber"),
  CONSTRAINT "StaffMember_campus_tenant_fk" FOREIGN KEY ("organizationId","campusId")
    REFERENCES public."Campus"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "StaffMember_names_check" CHECK (
    length(trim("firstName")) BETWEEN 1 AND 100 AND length(trim("lastName")) BETWEEN 1 AND 100
  ),
  CONSTRAINT "StaffMember_position_check" CHECK (length(trim("position")) BETWEEN 1 AND 120)
);

CREATE INDEX "StaffMember_org_name_idx" ON public."StaffMember"("organizationId","lastName","firstName");
CREATE INDEX "StaffMember_org_campus_status_idx" ON public."StaffMember"("organizationId","campusId","status");
CREATE UNIQUE INDEX "StaffMember_org_email_key" ON public."StaffMember"("organizationId",lower("email"))
  WHERE "email" IS NOT NULL;

ALTER TABLE public."StaffMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffMember" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StaffMember_tenant_isolation" ON public."StaffMember"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());
