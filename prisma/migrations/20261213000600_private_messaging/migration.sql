-- Private parent-school conversations. Every row is tenant-scoped and portal access is bound to an active parent link.
CREATE TABLE public."SchoolMessageThread" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "parentUserId" uuid NOT NULL,
  "subject" varchar(160) NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'OPEN',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "SchoolMessageThread_tenant_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "SchoolMessageThread_parent_membership_fkey" FOREIGN KEY ("organizationId","parentUserId") REFERENCES public."Membership"("organizationId","userId") ON DELETE CASCADE,
  CONSTRAINT "SchoolMessageThread_subject_check" CHECK (length(btrim("subject")) BETWEEN 1 AND 160),
  CONSTRAINT "SchoolMessageThread_status_check" CHECK ("status" IN ('OPEN','CLOSED'))
);
CREATE INDEX "SchoolMessageThread_parent_updated_idx" ON public."SchoolMessageThread" ("organizationId","parentUserId","updatedAt" DESC);
CREATE INDEX "SchoolMessageThread_staff_updated_idx" ON public."SchoolMessageThread" ("organizationId","updatedAt" DESC);
CREATE TABLE public."SchoolMessage" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "threadId" uuid NOT NULL,
  "senderUserId" uuid NOT NULL,
  "senderType" varchar(8) NOT NULL,
  "body" varchar(5000) NOT NULL,
  "readAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "SchoolMessage_tenant_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "SchoolMessage_thread_fkey" FOREIGN KEY ("organizationId","threadId") REFERENCES public."SchoolMessageThread"("organizationId","id") ON DELETE CASCADE,
  CONSTRAINT "SchoolMessage_sender_membership_fkey" FOREIGN KEY ("organizationId","senderUserId") REFERENCES public."Membership"("organizationId","userId") ON DELETE CASCADE,
  CONSTRAINT "SchoolMessage_sender_type_check" CHECK ("senderType" IN ('PARENT','STAFF')),
  CONSTRAINT "SchoolMessage_body_check" CHECK (length(btrim("body")) BETWEEN 1 AND 5000)
);
CREATE INDEX "SchoolMessage_thread_created_idx" ON public."SchoolMessage" ("organizationId","threadId","createdAt");
ALTER TABLE public."SchoolMessageThread" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SchoolMessageThread" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SchoolMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SchoolMessage" FORCE ROW LEVEL SECURITY;
CREATE POLICY "SchoolMessageThread_staff_or_parent" ON public."SchoolMessageThread"
  FOR SELECT USING (
    "organizationId"=app_current_organization_id()
    AND ("parentUserId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid
        AND EXISTS (SELECT 1 FROM public."ParentPortalLink" pl
          WHERE pl."organizationId"="SchoolMessageThread"."organizationId"
            AND pl."userId"="SchoolMessageThread"."parentUserId" AND pl."status"='ACTIVE')
      OR EXISTS (
        SELECT 1 FROM public."MembershipRole" mr
        JOIN public."Role" r ON r."id"=mr."roleId" AND (r."organizationId" IS NULL OR r."organizationId"=mr."organizationId")
        JOIN public."RolePermission" rp ON rp."roleId"=r."id"
        JOIN public."Permission" p ON p."id"=rp."permissionId" AND p."key"='message.read'
        WHERE mr."organizationId"="SchoolMessageThread"."organizationId"
          AND mr."membershipId"=NULLIF(current_setting('app.current_membership_id',true),'')::uuid
      ))
  );
CREATE POLICY "SchoolMessageThread_parent_insert" ON public."SchoolMessageThread"
  FOR INSERT WITH CHECK (
    "organizationId"=app_current_organization_id()
    AND "parentUserId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public."ParentPortalLink" l
      WHERE l."organizationId"="SchoolMessageThread"."organizationId"
        AND l."userId"="SchoolMessageThread"."parentUserId" AND l."status"='ACTIVE')
  );
CREATE POLICY "SchoolMessageThread_owner_or_staff_update" ON public."SchoolMessageThread"
  FOR UPDATE USING (
    "organizationId"=app_current_organization_id()
    AND ("parentUserId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid
      OR EXISTS (
        SELECT 1 FROM public."MembershipRole" mr
        JOIN public."Role" r ON r."id"=mr."roleId" AND (r."organizationId" IS NULL OR r."organizationId"=mr."organizationId")
        JOIN public."RolePermission" rp ON rp."roleId"=r."id"
        JOIN public."Permission" p ON p."id"=rp."permissionId" AND p."key"='message.reply'
        WHERE mr."organizationId"="SchoolMessageThread"."organizationId"
          AND mr."membershipId"=NULLIF(current_setting('app.current_membership_id',true),'')::uuid
      ))
  ) WITH CHECK ("organizationId"=app_current_organization_id());
CREATE POLICY "SchoolMessage_tenant_select" ON public."SchoolMessage"
  FOR SELECT USING (
    "organizationId"=app_current_organization_id()
    AND EXISTS (SELECT 1 FROM public."SchoolMessageThread" t
      WHERE t."organizationId"="SchoolMessage"."organizationId" AND t."id"="SchoolMessage"."threadId"
        AND (t."parentUserId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid
          OR EXISTS (
            SELECT 1 FROM public."MembershipRole" mr
            JOIN public."Role" r ON r."id"=mr."roleId" AND (r."organizationId" IS NULL OR r."organizationId"=mr."organizationId")
            JOIN public."RolePermission" rp ON rp."roleId"=r."id"
            JOIN public."Permission" p ON p."id"=rp."permissionId" AND p."key"='message.read'
            WHERE mr."organizationId"=t."organizationId"
              AND mr."membershipId"=NULLIF(current_setting('app.current_membership_id',true),'')::uuid
          )))
  );
CREATE POLICY "SchoolMessage_tenant_insert" ON public."SchoolMessage"
  FOR INSERT WITH CHECK (
    "organizationId"=app_current_organization_id()
    AND "senderUserId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public."SchoolMessageThread" t
      WHERE t."organizationId"="SchoolMessage"."organizationId" AND t."id"="SchoolMessage"."threadId"
        AND ((t."parentUserId"="SchoolMessage"."senderUserId" AND "SchoolMessage"."senderType"='PARENT')
          OR (t."status"='OPEN' AND "SchoolMessage"."senderType"='STAFF'
            AND EXISTS (
              SELECT 1 FROM public."MembershipRole" mr
              JOIN public."Role" r ON r."id"=mr."roleId" AND (r."organizationId" IS NULL OR r."organizationId"=mr."organizationId")
              JOIN public."RolePermission" rp ON rp."roleId"=r."id"
              JOIN public."Permission" p ON p."id"=rp."permissionId" AND p."key"='message.reply'
              WHERE mr."organizationId"=t."organizationId"
                AND mr."membershipId"=NULLIF(current_setting('app.current_membership_id',true),'')::uuid
            ))))
  );
GRANT SELECT,INSERT,UPDATE ON public."SchoolMessageThread" TO klarysmart_runtime;
GRANT SELECT,INSERT ON public."SchoolMessage" TO klarysmart_runtime;

BEGIN;

CREATE POLICY "Permission_catalog_migration_insert"
  ON public."Permission"
  FOR INSERT
  TO klarysmart_migrator
  WITH CHECK (true);

INSERT INTO public."Permission" ("id","key","description") VALUES
 ('61000000-0000-4000-8000-000000000079','message.read','Consulter les conversations des parents avec l’établissement.'),
 ('61000000-0000-4000-8000-000000000080','message.reply','Répondre aux conversations des parents.')
ON CONFLICT ("key") DO NOTHING;

DROP POLICY "Permission_catalog_migration_insert" ON public."Permission";

COMMIT;
