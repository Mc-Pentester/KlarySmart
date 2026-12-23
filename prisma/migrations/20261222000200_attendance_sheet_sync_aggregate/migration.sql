-- Introduce one versioned synchronization aggregate per class and attendance date.
-- Existing attendance rows are grouped into sheets without changing their IDs or values.
BEGIN;
CREATE TABLE public."AttendanceSheet" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "schoolClassId" uuid NOT NULL,
  "attendanceDate" date NOT NULL,
  "syncVersion" integer NOT NULL DEFAULT 1,
  "recordedByUserId" uuid NOT NULL,
  "updatedByUserId" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "AttendanceSheet_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AttendanceSheet_tenant_id_key" UNIQUE ("organizationId", "id"),
  CONSTRAINT "AttendanceSheet_class_date_key" UNIQUE ("organizationId", "schoolClassId", "attendanceDate"),
  CONSTRAINT "AttendanceSheet_syncVersion_check" CHECK ("syncVersion" >= 1),
  CONSTRAINT "AttendanceSheet_organization_fkey" FOREIGN KEY ("organizationId")
    REFERENCES public."Organization"("id") ON DELETE CASCADE,
  CONSTRAINT "AttendanceSheet_class_fkey" FOREIGN KEY ("organizationId", "schoolClassId")
    REFERENCES public."SchoolClass"("organizationId", "id") ON DELETE RESTRICT
);
INSERT INTO public."AttendanceSheet"
  ("id", "organizationId", "schoolClassId", "attendanceDate", "syncVersion",
   "recordedByUserId", "updatedByUserId", "createdAt", "updatedAt")
SELECT gen_random_uuid(), ar."organizationId", e."schoolClassId", ar."attendanceDate", 1,
  (array_agg(ar."recordedByUserId" ORDER BY ar."createdAt", ar."id"))[1],
  (array_agg(COALESCE(ar."updatedByUserId", ar."recordedByUserId") ORDER BY ar."updatedAt" DESC, ar."id"))[1],
  MIN(ar."createdAt"), MAX(ar."updatedAt")
FROM public."AttendanceRecord" ar
JOIN public."StudentEnrollment" e
  ON e."organizationId" = ar."organizationId" AND e."id" = ar."enrollmentId"
GROUP BY ar."organizationId", e."schoolClassId", ar."attendanceDate";
ALTER TABLE public."AttendanceRecord" ADD COLUMN "sheetId" uuid;
UPDATE public."AttendanceRecord" ar
SET "sheetId" = sheet."id"
FROM public."StudentEnrollment" e
JOIN public."AttendanceSheet" sheet
  ON sheet."organizationId" = e."organizationId" AND sheet."schoolClassId" = e."schoolClassId"
WHERE e."organizationId" = ar."organizationId" AND e."id" = ar."enrollmentId"
  AND sheet."attendanceDate" = ar."attendanceDate";
ALTER TABLE public."AttendanceRecord"
  ALTER COLUMN "sheetId" SET NOT NULL,
  ADD CONSTRAINT "AttendanceRecord_sheet_fkey"
    FOREIGN KEY ("organizationId", "sheetId")
    REFERENCES public."AttendanceSheet"("organizationId", "id") ON DELETE CASCADE,
  ADD CONSTRAINT "AttendanceRecord_sheet_enrollment_key"
    UNIQUE ("organizationId", "sheetId", "enrollmentId");
CREATE INDEX "AttendanceSheet_tenant_date_idx"
  ON public."AttendanceSheet" ("organizationId", "attendanceDate");
ALTER TABLE public."AttendanceSheet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AttendanceSheet" FORCE ROW LEVEL SECURITY;
CREATE POLICY "AttendanceSheet_tenant_isolation" ON public."AttendanceSheet"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

-- The runtime role uses this table for online attendance and the tenant-scoped sync worker.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."AttendanceSheet" TO klarysmart_runtime;

COMMIT;
