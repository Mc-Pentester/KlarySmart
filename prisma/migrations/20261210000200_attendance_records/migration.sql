CREATE TYPE public."AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED');

CREATE TABLE public."AttendanceRecord" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "enrollmentId" uuid NOT NULL,
  "attendanceDate" date NOT NULL,
  "status" public."AttendanceStatus" NOT NULL,
  "reason" varchar(500),
  "recordedByUserId" uuid NOT NULL,
  "updatedByUserId" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "AttendanceRecord_tenant_id_key" UNIQUE ("organizationId", "id"),
  CONSTRAINT "AttendanceRecord_organization_fkey"
    FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE CASCADE,
  CONSTRAINT "AttendanceRecord_enrollment_date_key" UNIQUE ("organizationId", "enrollmentId", "attendanceDate"),
  CONSTRAINT "AttendanceRecord_enrollment_fkey"
    FOREIGN KEY ("organizationId", "enrollmentId")
    REFERENCES public."StudentEnrollment"("organizationId", "id") ON DELETE RESTRICT,
  CONSTRAINT "AttendanceRecord_reason_check"
    CHECK ("reason" IS NULL OR length("reason") <= 500)
);

CREATE INDEX "AttendanceRecord_tenant_date_idx"
  ON public."AttendanceRecord" ("organizationId", "attendanceDate");
CREATE INDEX "AttendanceRecord_tenant_enrollment_date_idx"
  ON public."AttendanceRecord" ("organizationId", "enrollmentId", "attendanceDate");

ALTER TABLE public."AttendanceRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AttendanceRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AttendanceRecord_tenant_isolation" ON public."AttendanceRecord"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

