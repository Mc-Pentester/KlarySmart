CREATE TYPE public."StudentStatus" AS ENUM ('ACTIVE', 'WITHDRAWN', 'GRADUATED', 'ARCHIVED');

CREATE TABLE public."Student" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL REFERENCES public."Organization"("id") ON DELETE CASCADE,
  "campusId" uuid,
  "admissionNumber" varchar(40) NOT NULL,
  "firstName" varchar(100) NOT NULL,
  "lastName" varchar(100) NOT NULL,
  "dateOfBirth" date,
  "status" public."StudentStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "Student_tenant_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "Student_admission_number_key" UNIQUE ("organizationId","admissionNumber"),
  CONSTRAINT "Student_campus_tenant_fkey"
    FOREIGN KEY ("organizationId","campusId")
    REFERENCES public."Campus"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "Student_admission_number_check"
    CHECK (length(btrim("admissionNumber")) BETWEEN 1 AND 40),
  CONSTRAINT "Student_first_name_check" CHECK (length(btrim("firstName")) BETWEEN 1 AND 100),
  CONSTRAINT "Student_last_name_check" CHECK (length(btrim("lastName")) BETWEEN 1 AND 100)
);
CREATE INDEX "Student_tenant_name_idx" ON public."Student" ("organizationId","lastName","firstName");
CREATE INDEX "Student_tenant_campus_status_idx" ON public."Student" ("organizationId","campusId","status");

CREATE TABLE public."Guardian" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL REFERENCES public."Organization"("id") ON DELETE CASCADE,
  "firstName" varchar(100) NOT NULL,
  "lastName" varchar(100) NOT NULL,
  "phone" varchar(30),
  "email" varchar(254),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "Guardian_tenant_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "Guardian_first_name_check" CHECK (length(btrim("firstName")) BETWEEN 1 AND 100),
  CONSTRAINT "Guardian_last_name_check" CHECK (length(btrim("lastName")) BETWEEN 1 AND 100),
  CONSTRAINT "Guardian_phone_check" CHECK ("phone" IS NULL OR length("phone") BETWEEN 3 AND 30),
  CONSTRAINT "Guardian_email_check" CHECK ("email" IS NULL OR length("email") <= 254)
);
CREATE INDEX "Guardian_tenant_name_idx" ON public."Guardian" ("organizationId","lastName","firstName");

CREATE TABLE public."StudentGuardian" (
  "organizationId" uuid NOT NULL,
  "studentId" uuid NOT NULL,
  "guardianId" uuid NOT NULL,
  "relationship" varchar(40) NOT NULL,
  "isPrimary" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "StudentGuardian_pkey" PRIMARY KEY ("organizationId","studentId","guardianId"),
  CONSTRAINT "StudentGuardian_student_tenant_fkey"
    FOREIGN KEY ("organizationId","studentId")
    REFERENCES public."Student"("organizationId","id") ON DELETE CASCADE,
  CONSTRAINT "StudentGuardian_guardian_tenant_fkey"
    FOREIGN KEY ("organizationId","guardianId")
    REFERENCES public."Guardian"("organizationId","id") ON DELETE CASCADE,
  CONSTRAINT "StudentGuardian_relationship_check"
    CHECK (length(btrim("relationship")) BETWEEN 1 AND 40)
);
CREATE INDEX "StudentGuardian_tenant_guardian_idx" ON public."StudentGuardian" ("organizationId","guardianId");

ALTER TABLE public."Student" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Student" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Guardian" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Guardian" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."StudentGuardian" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StudentGuardian" FORCE ROW LEVEL SECURITY;

CREATE POLICY "Student_tenant_isolation" ON public."Student"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());
CREATE POLICY "Guardian_tenant_isolation" ON public."Guardian"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());
CREATE POLICY "StudentGuardian_tenant_isolation" ON public."StudentGuardian"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());
