-- Phase 8: allow recipients to mark incoming private messages as read, without granting access to other columns.
-- Existing Direction roles also receive the new communication permissions.
BEGIN;

-- This global role backfill is a migration operation, not a tenant-scoped
-- runtime write. Grant only this migration transaction the required RLS path.
CREATE POLICY "Role_migration_seed_select"
  ON public."Role"
  FOR SELECT TO klarysmart_migrator
  USING (true);
CREATE POLICY "RolePermission_migration_seed_insert"
  ON public."RolePermission"
  FOR INSERT TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."RolePermission" ("roleId","permissionId")
SELECT r."id", p."id"
FROM public."Role" r
CROSS JOIN public."Permission" p
WHERE r."key"='direction' AND p."key" IN ('message.read','message.reply')
ON CONFLICT DO NOTHING;

DROP POLICY "RolePermission_migration_seed_insert" ON public."RolePermission";
DROP POLICY "Role_migration_seed_select" ON public."Role";

COMMIT;

GRANT UPDATE ("readAt") ON public."SchoolMessage" TO klarysmart_runtime;

CREATE POLICY "SchoolMessage_recipient_mark_read" ON public."SchoolMessage"
  FOR UPDATE
  USING (
    "organizationId"=app_current_organization_id()
    AND "readAt" IS NULL
    AND EXISTS (
      SELECT 1 FROM public."SchoolMessageThread" t
      WHERE t."organizationId"="SchoolMessage"."organizationId"
        AND t."id"="SchoolMessage"."threadId"
        AND (
          (t."parentUserId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid
            AND "SchoolMessage"."senderType"='STAFF')
          OR
          ("SchoolMessage"."senderType"='PARENT' AND EXISTS (
            SELECT 1 FROM public."MembershipRole" mr
            JOIN public."Role" r ON r."id"=mr."roleId"
              AND (r."organizationId" IS NULL OR r."organizationId"=mr."organizationId")
            JOIN public."RolePermission" rp ON rp."roleId"=r."id"
            JOIN public."Permission" p ON p."id"=rp."permissionId"
              AND p."key"='message.read'
            WHERE mr."organizationId"=t."organizationId"
              AND mr."membershipId"=NULLIF(current_setting('app.current_membership_id',true),'')::uuid
          ))
        )
    )
  )
  WITH CHECK (
    "organizationId"=app_current_organization_id()
    AND "readAt" IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public."SchoolMessageThread" t
      WHERE t."organizationId"="SchoolMessage"."organizationId"
        AND t."id"="SchoolMessage"."threadId"
        AND (
          (t."parentUserId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid
            AND "SchoolMessage"."senderType"='STAFF')
          OR
          ("SchoolMessage"."senderType"='PARENT' AND EXISTS (
            SELECT 1 FROM public."MembershipRole" mr
            JOIN public."Role" r ON r."id"=mr."roleId"
              AND (r."organizationId" IS NULL OR r."organizationId"=mr."organizationId")
            JOIN public."RolePermission" rp ON rp."roleId"=r."id"
            JOIN public."Permission" p ON p."id"=rp."permissionId"
              AND p."key"='message.read'
            WHERE mr."organizationId"=t."organizationId"
              AND mr."membershipId"=NULLIF(current_setting('app.current_membership_id',true),'')::uuid
          ))
        )
    )
  );
