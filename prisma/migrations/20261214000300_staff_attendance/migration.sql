-- Phase 9.3: dedicated staff attendance, separate from student attendance.
CREATE TYPE public."StaffAttendanceStatus" AS ENUM ('PRESENT','ABSENT','LATE','ON_LEAVE');
CREATE TABLE public."StaffAttendanceRecord" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "staffMemberId" uuid NOT NULL,
 "attendanceDate" date NOT NULL,
 "status" public."StaffAttendanceStatus" NOT NULL,
 "clockIn" time,
 "clockOut" time,
 "reason" varchar(500),
 "recordedByUserId" uuid NOT NULL,
 "updatedByUserId" uuid,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 "updatedAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "StaffAttendance_org_id_key" UNIQUE ("organizationId","id"),
 CONSTRAINT "StaffAttendance_org_staff_date_key" UNIQUE ("organizationId","staffMemberId","attendanceDate"),
 CONSTRAINT "StaffAttendance_staff_tenant_fk" FOREIGN KEY ("organizationId","staffMemberId") REFERENCES public."StaffMember"("organizationId","id") ON DELETE RESTRICT,
 CONSTRAINT "StaffAttendance_clock_order_check" CHECK ("clockIn" IS NULL OR "clockOut" IS NULL OR "clockOut">="clockIn"),
 CONSTRAINT "StaffAttendance_absence_clock_check" CHECK ("status" NOT IN ('ABSENT','ON_LEAVE') OR ("clockIn" IS NULL AND "clockOut" IS NULL)),
 CONSTRAINT "StaffAttendance_late_clock_check" CHECK ("status"<>'LATE' OR "clockIn" IS NOT NULL),
 CONSTRAINT "StaffAttendance_reason_check" CHECK ("reason" IS NULL OR length("reason") BETWEEN 1 AND 500)
);
CREATE INDEX "StaffAttendance_org_date_status_idx" ON public."StaffAttendanceRecord"("organizationId","attendanceDate","status");
CREATE INDEX "StaffAttendance_org_staff_date_idx" ON public."StaffAttendanceRecord"("organizationId","staffMemberId","attendanceDate" DESC);
ALTER TABLE public."StaffAttendanceRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffAttendanceRecord" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StaffAttendance_tenant_isolation" ON public."StaffAttendanceRecord"
 USING ("organizationId"=app_current_organization_id())
 WITH CHECK ("organizationId"=app_current_organization_id());
BEGIN;

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT
  TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission" ("id","key","description") VALUES
 ('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9082','staff.attendance.read','Consulter les présences du personnel.'),
 ('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9083','staff.attendance.create','Enregistrer les présences du personnel.'),
 ('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9084','staff.attendance.update','Corriger les présences du personnel.')
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

COMMIT;
