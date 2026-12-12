-- Phase 10: tenant-scoped academic, financial and administrative statistics.
BEGIN;

-- These are global catalogue/backfill writes, not tenant runtime operations.
-- Temporary policies apply only to this trusted migration transaction.
CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT TO klarysmart_migrator
  WITH CHECK (true);
CREATE POLICY "Role_migration_seed_select"
  ON public."Role"
  FOR SELECT TO klarysmart_migrator
  USING (true);
CREATE POLICY "RolePermission_migration_seed_insert"
  ON public."RolePermission"
  FOR INSERT TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission"("id","key","description")
VALUES ('d8a2c4e6-1f30-4a7b-9c52-8e6f0a1b2c34','report.statistics.read','Consulter les rapports et indicateurs académiques, financiers et administratifs.')
ON CONFLICT ("key") DO NOTHING;

-- Grant only the built-in Direction role (local or global template), never custom roles.
INSERT INTO public."RolePermission"("roleId","permissionId")
SELECT role."id", permission."id"
FROM public."Role" role
JOIN public."Permission" permission ON permission."key" = 'report.statistics.read'
WHERE role."key" = 'direction'
ON CONFLICT DO NOTHING;

DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";
DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

COMMIT;

