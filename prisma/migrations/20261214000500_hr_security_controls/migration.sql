-- Phase 9.5: separation of duties for sensitive payroll operations.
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
VALUES ('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9090','staff.payroll.settle','Enregistrer le règlement administratif d’une paie approuvée.')
ON CONFLICT ("key") DO NOTHING;

-- Backfill the full payroll permission set for existing Direction roles.
-- Custom roles are not broadened: they must be explicitly configured by the school.
INSERT INTO public."RolePermission"("roleId","permissionId")
SELECT role."id", permission."id"
FROM public."Role" role
JOIN public."Permission" permission
  ON permission."key" = ANY(ARRAY[
    'staff.payroll.read',
    'staff.payroll.profile.manage',
    'staff.payroll.rules.manage',
    'staff.payroll.run',
    'staff.payroll.approve',
    'staff.payroll.settle'
  ]::text[])
WHERE role."key"='direction' AND role."organizationId" IS NOT NULL
ON CONFLICT DO NOTHING;

DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";
DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

COMMIT;

CREATE OR REPLACE FUNCTION public.guard_payroll_run_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT ((OLD."status"='DRAFT' AND NEW."status"='APPROVED') OR (OLD."status"='APPROVED' AND NEW."status"='PAID')) THEN
    RAISE EXCEPTION 'Invalid payroll state transition';
  END IF;
  IF (to_jsonb(NEW)-ARRAY['status','approvedAt','approvedByUserId','paidAt','paidByUserId','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','approvedAt','approvedByUserId','paidAt','paidByUserId','updatedAt']) THEN
    RAISE EXCEPTION 'Payroll run data is immutable during state transitions';
  END IF;
  IF NEW."status"='APPROVED' AND (NEW."approvedByUserId" IS NULL OR NEW."approvedByUserId"=NEW."createdByUserId") THEN
    RAISE EXCEPTION 'Payroll creator cannot approve their own run';
  END IF;
  IF NEW."status"='PAID' AND (NEW."paidByUserId" IS NULL OR NEW."paidByUserId"=NEW."createdByUserId" OR NEW."paidByUserId"=NEW."approvedByUserId") THEN
    RAISE EXCEPTION 'Payroll settlement requires a third distinct actor';
  END IF;
  RETURN NEW;
END $$;
