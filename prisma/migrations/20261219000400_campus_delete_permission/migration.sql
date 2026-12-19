-- Add a narrowly scoped campus deletion permission and grant it only to
-- existing tenant Direction roles. Custom roles remain unchanged.
BEGIN;

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission" ("id", "key", "description")
VALUES (
  'a9d2c5f4-7b31-4e86-9a20-6c4f1b8d735e',
  'campus.delete',
  'Supprimer logiquement un campus.'
)
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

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
JOIN public."Permission" AS permission ON permission."key" = 'campus.delete'
WHERE role."key" = 'direction'
  AND role."organizationId" IS NOT NULL
ON CONFLICT DO NOTHING;

DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";

COMMIT;
