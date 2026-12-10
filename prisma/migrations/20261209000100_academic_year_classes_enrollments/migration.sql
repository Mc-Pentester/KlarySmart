-- Tenant-scoped academic years, classes and student class assignments.
CREATE TYPE public."AcademicYearStatus" AS ENUM ('PLANNED', 'ACTIVE', 'CLOSED');
CREATE TYPE public."EnrollmentStatus" AS ENUM ('ACTIVE', 'WITHDRAWN');

CREATE TABLE public."AcademicYear" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL REFERENCES public."Organization"("id") ON DELETE CASCADE,
  "name" varchar(40) NOT NULL,
  "startsOn" date NOT NULL,
  "endsOn" date NOT NULL,
  "status" public."AcademicYearStatus" NOT NULL DEFAULT 'PLANNED',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "AcademicYear_tenant_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "AcademicYear_name_key" UNIQUE ("organizationId","name"),
  CONSTRAINT "AcademicYear_dates_check" CHECK ("startsOn" < "endsOn"),
  CONSTRAINT "AcademicYear_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 40)
);
CREATE UNIQUE INDEX "AcademicYear_one_active_per_tenant_idx"
  ON public."AcademicYear" ("organizationId") WHERE "status" = 'ACTIVE';
CREATE INDEX "AcademicYear_tenant_status_start_idx" ON public."AcademicYear" ("organizationId","status","startsOn");

CREATE TABLE public."SchoolClass" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "academicYearId" uuid NOT NULL,
  "campusId" uuid,
  "name" varchar(100) NOT NULL,
  "code" varchar(32) NOT NULL,
  "educationStage" varchar(30) NOT NULL DEFAULT 'FUNDAMENTAL_1',
  "gradeLevel" varchar(40) NOT NULL,
  "capacity" integer,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "SchoolClass_tenant_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "SchoolClass_year_code_key" UNIQUE ("organizationId","academicYearId","code"),
  CONSTRAINT "SchoolClass_org_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE CASCADE,
  CONSTRAINT "SchoolClass_year_fkey" FOREIGN KEY ("organizationId","academicYearId") REFERENCES public."AcademicYear"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "SchoolClass_campus_fkey" FOREIGN KEY ("organizationId","campusId") REFERENCES public."Campus"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "SchoolClass_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 100),
  CONSTRAINT "SchoolClass_code_check" CHECK (length(btrim("code")) BETWEEN 1 AND 32),
  CONSTRAINT "SchoolClass_grade_check" CHECK (length(btrim("gradeLevel")) BETWEEN 1 AND 40),
  CONSTRAINT "SchoolClass_education_stage_check" CHECK ("educationStage" IN ('PRESCHOOL','FUNDAMENTAL_1','FUNDAMENTAL_2','FUNDAMENTAL_3','SECONDARY','OTHER')),
  CONSTRAINT "SchoolClass_capacity_check" CHECK ("capacity" IS NULL OR "capacity" BETWEEN 1 AND 5000)
);
CREATE INDEX "SchoolClass_tenant_year_campus_idx" ON public."SchoolClass" ("organizationId","academicYearId","campusId");

CREATE TABLE public."StudentEnrollment" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "studentId" uuid NOT NULL,
  "academicYearId" uuid NOT NULL,
  "schoolClassId" uuid NOT NULL,
  "status" public."EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
  "enrolledAt" timestamptz NOT NULL DEFAULT now(),
  "withdrawnAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "StudentEnrollment_tenant_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "StudentEnrollment_org_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE CASCADE,
  CONSTRAINT "StudentEnrollment_student_fkey" FOREIGN KEY ("organizationId","studentId") REFERENCES public."Student"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "StudentEnrollment_year_fkey" FOREIGN KEY ("organizationId","academicYearId") REFERENCES public."AcademicYear"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "StudentEnrollment_class_fkey" FOREIGN KEY ("organizationId","schoolClassId") REFERENCES public."SchoolClass"("organizationId","id") ON DELETE RESTRICT,
  CONSTRAINT "StudentEnrollment_dates_check" CHECK ("withdrawnAt" IS NULL OR "withdrawnAt" >= "enrolledAt")
);
CREATE UNIQUE INDEX "StudentEnrollment_one_active_year_idx"
  ON public."StudentEnrollment" ("organizationId","studentId","academicYearId")
  WHERE "status" = 'ACTIVE';
CREATE INDEX "StudentEnrollment_class_status_idx" ON public."StudentEnrollment" ("organizationId","academicYearId","schoolClassId","status");
CREATE INDEX "StudentEnrollment_student_year_idx" ON public."StudentEnrollment" ("organizationId","studentId","academicYearId","status");

ALTER TABLE public."AcademicYear" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AcademicYear" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SchoolClass" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SchoolClass" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."StudentEnrollment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StudentEnrollment" FORCE ROW LEVEL SECURITY;

CREATE POLICY "AcademicYear_tenant_isolation" ON public."AcademicYear"
 USING ("organizationId" = app_current_organization_id())
 WITH CHECK ("organizationId" = app_current_organization_id());
CREATE POLICY "SchoolClass_tenant_isolation" ON public."SchoolClass"
 USING ("organizationId" = app_current_organization_id())
 WITH CHECK ("organizationId" = app_current_organization_id());
CREATE POLICY "StudentEnrollment_tenant_isolation" ON public."StudentEnrollment"
 USING ("organizationId" = app_current_organization_id())
 WITH CHECK ("organizationId" = app_current_organization_id());

GRANT SELECT, INSERT, UPDATE ON TABLE public."AcademicYear" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."SchoolClass" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."StudentEnrollment" TO klarysmart_runtime;
