-- Add soft deletion for attendance aggregates and a dedicated least-privilege grant.
BEGIN;

ALTER TABLE public."AttendanceSheet"
  ADD COLUMN "deletedAt" timestamptz;

-- Keep one active sheet per class/date while allowing a deleted sheet to be recreated.
ALTER TABLE public."AttendanceSheet"
  DROP CONSTRAINT IF EXISTS "AttendanceSheet_organizationId_schoolClassId_attendanceDate_key";
CREATE UNIQUE INDEX "AttendanceSheet_active_class_date_key"
  ON public."AttendanceSheet" ("organizationId", "schoolClassId", "attendanceDate")
  WHERE "deletedAt" IS NULL;

CREATE INDEX "AttendanceSheet_tenant_deleted_idx"
  ON public."AttendanceSheet" ("organizationId", "deletedAt", "id");

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT
  TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission" ("id", "key", "description")
VALUES ('d1c2e3f4-5a6b-47c8-9d0e-1f2a3b4c5d6e', 'attendance.delete', 'Supprimer logiquement une feuille de présence.')
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

-- Match the existing least-privilege pattern: grant deletion only to tenant
-- Direction roles. Existing custom roles are deliberately left unchanged.
CREATE POLICY "Role_migration_seed_select"
  ON public."Role"
  FOR SELECT TO klarysmart_migrator
  USING (true);

CREATE POLICY "RolePermission_migration_seed_insert"
  ON public."RolePermission"
  FOR INSERT TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM public."Role" AS role
JOIN public."Permission" AS permission ON permission."key" = 'attendance.delete'
WHERE role."key" = 'direction'
  AND role."organizationId" IS NOT NULL
ON CONFLICT DO NOTHING;

DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";

COMMIT;
