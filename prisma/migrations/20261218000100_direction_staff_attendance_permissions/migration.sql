-- Backfill the dedicated staff-attendance permissions for schools whose
-- Direction role was initialized before the HR attendance module was added.
-- Existing grants are preserved; custom roles and global templates are untouched.
BEGIN;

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
JOIN public."Permission" AS permission
  ON permission."key" = ANY(ARRAY[
    'student.create',
    'report.statistics.read',
    'staff.attendance.read',
    'staff.attendance.create',
    'staff.attendance.update'
  ]::text[])
WHERE role."key" = 'direction'
  AND role."organizationId" IS NOT NULL
ON CONFLICT DO NOTHING;

DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";

COMMIT;
