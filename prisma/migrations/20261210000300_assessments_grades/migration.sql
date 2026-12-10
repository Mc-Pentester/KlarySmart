CREATE TYPE public."AssessmentStatus" AS ENUM ('DRAFT', 'PUBLISHED');

ALTER TABLE public."StudentEnrollment"
  ADD CONSTRAINT "StudentEnrollment_tenant_class_year_key"
  UNIQUE ("organizationId", "id", "schoolClassId", "academicYearId");

CREATE TABLE public."Subject" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "code" varchar(32) NOT NULL,
  "name" varchar(120) NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "Subject_tenant_id_key" UNIQUE ("organizationId", "id"),
  CONSTRAINT "Subject_tenant_code_key" UNIQUE ("organizationId", "code"),
  CONSTRAINT "Subject_organization_fkey" FOREIGN KEY ("organizationId")
    REFERENCES public."Organization"("id") ON DELETE CASCADE
);
CREATE INDEX "Subject_tenant_name_idx" ON public."Subject" ("organizationId", "name");

CREATE TABLE public."ClassSubject" (
  "organizationId" uuid NOT NULL,
  "schoolClassId" uuid NOT NULL,
  "academicYearId" uuid NOT NULL,
  "subjectId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ClassSubject_pkey" PRIMARY KEY ("organizationId", "schoolClassId", "academicYearId", "subjectId"),
  CONSTRAINT "ClassSubject_class_year_fkey" FOREIGN KEY ("organizationId", "schoolClassId", "academicYearId")
    REFERENCES public."SchoolClass"("organizationId", "id", "academicYearId") ON DELETE CASCADE,
  CONSTRAINT "ClassSubject_subject_fkey" FOREIGN KEY ("organizationId", "subjectId")
    REFERENCES public."Subject"("organizationId", "id") ON DELETE RESTRICT
);
CREATE INDEX "ClassSubject_tenant_subject_idx" ON public."ClassSubject" ("organizationId", "subjectId");

CREATE TABLE public."Assessment" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "schoolClassId" uuid NOT NULL,
  "academicYearId" uuid NOT NULL,
  "subjectId" uuid NOT NULL,
  "title" varchar(160) NOT NULL,
  "assessmentType" varchar(40) NOT NULL,
  "period" varchar(40) NOT NULL,
  "heldOn" date NOT NULL,
  "maxPoints" numeric(7,2) NOT NULL,
  "coefficient" numeric(5,2) NOT NULL DEFAULT 1,
  "status" public."AssessmentStatus" NOT NULL DEFAULT 'DRAFT',
  "createdByUserId" uuid NOT NULL,
  "publishedByUserId" uuid,
  "publishedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "Assessment_tenant_id_key" UNIQUE ("organizationId", "id"),
  CONSTRAINT "Assessment_tenant_class_year_key" UNIQUE ("organizationId", "id", "schoolClassId", "academicYearId"),
  CONSTRAINT "Assessment_class_year_fkey" FOREIGN KEY ("organizationId", "schoolClassId", "academicYearId")
    REFERENCES public."SchoolClass"("organizationId", "id", "academicYearId") ON DELETE CASCADE,
  CONSTRAINT "Assessment_subject_fkey" FOREIGN KEY ("organizationId", "schoolClassId", "academicYearId", "subjectId")
    REFERENCES public."ClassSubject"("organizationId", "schoolClassId", "academicYearId", "subjectId") ON DELETE RESTRICT,
  CONSTRAINT "Assessment_max_points_check" CHECK ("maxPoints" > 0 AND "maxPoints" <= 10000),
  CONSTRAINT "Assessment_coefficient_check" CHECK ("coefficient" > 0 AND "coefficient" <= 100),
  CONSTRAINT "Assessment_publication_check" CHECK (
    ("status" = 'DRAFT' AND "publishedAt" IS NULL AND "publishedByUserId" IS NULL)
    OR ("status" = 'PUBLISHED' AND "publishedAt" IS NOT NULL AND "publishedByUserId" IS NOT NULL)
  )
);
CREATE INDEX "Assessment_tenant_class_date_idx" ON public."Assessment" ("organizationId", "schoolClassId", "academicYearId", "heldOn");
CREATE INDEX "Assessment_tenant_subject_period_idx" ON public."Assessment" ("organizationId", "subjectId", "period");

CREATE TABLE public."Grade" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "assessmentId" uuid NOT NULL,
  "enrollmentId" uuid NOT NULL,
  "schoolClassId" uuid NOT NULL,
  "academicYearId" uuid NOT NULL,
  "points" numeric(7,2) NOT NULL,
  "comment" varchar(500),
  "recordedByUserId" uuid NOT NULL,
  "updatedByUserId" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "Grade_tenant_id_key" UNIQUE ("organizationId", "id"),
  CONSTRAINT "Grade_tenant_assessment_enrollment_key" UNIQUE ("organizationId", "assessmentId", "enrollmentId"),
  CONSTRAINT "Grade_assessment_class_year_fkey" FOREIGN KEY ("organizationId", "assessmentId", "schoolClassId", "academicYearId")
    REFERENCES public."Assessment"("organizationId", "id", "schoolClassId", "academicYearId") ON DELETE CASCADE,
  CONSTRAINT "Grade_enrollment_class_year_fkey" FOREIGN KEY ("organizationId", "enrollmentId", "schoolClassId", "academicYearId")
    REFERENCES public."StudentEnrollment"("organizationId", "id", "schoolClassId", "academicYearId") ON DELETE RESTRICT,
  CONSTRAINT "Grade_points_check" CHECK ("points" >= 0 AND "points" <= 10000),
  CONSTRAINT "Grade_comment_check" CHECK ("comment" IS NULL OR length("comment") <= 500)
);
CREATE INDEX "Grade_tenant_enrollment_year_idx" ON public."Grade" ("organizationId", "enrollmentId", "academicYearId");
CREATE INDEX "Grade_tenant_assessment_idx" ON public."Grade" ("organizationId", "assessmentId");

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['Subject', 'ClassSubject', 'Assessment', 'Grade']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I USING ("organizationId" = app_current_organization_id()) WITH CHECK ("organizationId" = app_current_organization_id())',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;
END $$;
