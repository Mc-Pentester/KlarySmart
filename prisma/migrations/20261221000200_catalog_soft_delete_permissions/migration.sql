-- Add explicit catalog deletion permissions. Existing custom roles are not widened.
BEGIN;
CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission" FOR INSERT TO klarysmart_migrator WITH CHECK (true);
INSERT INTO public."Permission" ("id","key","description") VALUES
 ('b9d2c5f4-7b31-4e86-9a20-6c4f1b8d7351','class.delete','Supprimer logiquement une classe sans historique scolaire.'),
 ('b9d2c5f4-7b31-4e86-9a20-6c4f1b8d7352','subject.delete','Supprimer logiquement une matière non utilisée.'),
 ('b9d2c5f4-7b31-4e86-9a20-6c4f1b8d7353','class_subject.delete','Retirer une matière d’une classe sans effacer les évaluations.')
ON CONFLICT ("key") DO NOTHING;
DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";
CREATE POLICY "Role_migration_seed_select" ON public."Role" FOR SELECT TO klarysmart_migrator USING (true);
CREATE POLICY "RolePermission_migration_seed_insert" ON public."RolePermission" FOR INSERT TO klarysmart_migrator WITH CHECK (true);
INSERT INTO public."RolePermission" ("roleId","permissionId")
SELECT role."id", permission."id"
FROM public."Role" role
JOIN public."Permission" permission ON permission."key" IN ('class.delete','subject.delete','class_subject.delete')
WHERE role."key"='direction' AND role."organizationId" IS NOT NULL
ON CONFLICT DO NOTHING;
DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";
COMMIT;
