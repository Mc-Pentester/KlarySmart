-- Phase 9.5: separation of duties for sensitive payroll operations.
INSERT INTO public."Permission"("id","key","description")
VALUES ('9f6c2e18-7a41-4b93-8d20-1c5a7e3b9090','staff.payroll.settle','Enregistrer le règlement administratif d’une paie approuvée.')
ON CONFLICT ("key") DO NOTHING;

-- Preserve the existing Direction/administrator workflow after introducing the
-- dedicated settlement permission; narrower custom roles are not broadened.
INSERT INTO public."RolePermission"("roleId","permissionId")
SELECT rp."roleId", settle."id"
FROM public."RolePermission" rp
JOIN public."Role" role ON role."id"=rp."roleId" AND role."key"='direction'
JOIN public."Permission" approve ON approve."id"=rp."permissionId" AND approve."key"='staff.payroll.approve'
JOIN public."Permission" settle ON settle."key"='staff.payroll.settle'
ON CONFLICT DO NOTHING;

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
