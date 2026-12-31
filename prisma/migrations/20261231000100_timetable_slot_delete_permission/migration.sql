-- Add a dedicated permission for deleting an individual timetable slot.
-- Existing Direction roles receive the new capability; custom roles are unchanged.
BEGIN;
CREATE POLICY "Permission_catalog_migration_insert" ON public."Permission" FOR INSERT TO klarysmart_migrator WITH CHECK (true);
INSERT INTO public."Permission" ("id","key","description") VALUES
 ('b9d2c5f4-7b31-4e86-9a20-6c4f1b8d7354','timetable.delete','Supprimer un cours du planning scolaire.')
ON CONFLICT ("key") DO NOTHING;
DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";
CREATE POLICY "Role_migration_seed_select" ON public."Role" FOR SELECT TO klarysmart_migrator USING (true);
CREATE POLICY "RolePermission_migration_seed_insert" ON public."RolePermission" FOR INSERT TO klarysmart_migrator WITH CHECK (true);
INSERT INTO public."RolePermission" ("roleId","permissionId")
SELECT role."id", permission."id" FROM public."Role" role CROSS JOIN public."Permission" permission
WHERE role."key"='direction' AND role."organizationId" IS NOT NULL AND permission."key"='timetable.delete'
ON CONFLICT DO NOTHING;
DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";
COMMIT;
