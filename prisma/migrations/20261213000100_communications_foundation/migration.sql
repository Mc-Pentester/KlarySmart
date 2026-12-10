-- Phase 8: tenant-scoped announcements and in-app notifications.
CREATE TABLE public."Announcement" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),"organizationId" uuid NOT NULL,"authorUserId" uuid NOT NULL,
 "title" varchar(160) NOT NULL,"body" varchar(10000) NOT NULL,"audience" varchar(20) NOT NULL,
 "status" varchar(16) NOT NULL DEFAULT 'DRAFT',"publishedAt" timestamptz,"expiresAt" timestamptz,
 "createdAt" timestamptz NOT NULL DEFAULT now(),"updatedAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "Announcement_tenant_id_key" UNIQUE ("organizationId","id"),
 CONSTRAINT "Announcement_author_membership_fkey" FOREIGN KEY ("organizationId","authorUserId") REFERENCES public."Membership"("organizationId","userId") ON DELETE RESTRICT,
 CONSTRAINT "Announcement_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 160),
 CONSTRAINT "Announcement_body_check" CHECK (length(btrim("body")) BETWEEN 1 AND 10000),
 CONSTRAINT "Announcement_audience_check" CHECK ("audience" IN ('ALL_FAMILIES','PARENTS','STUDENTS')),
 CONSTRAINT "Announcement_status_check" CHECK ("status" IN ('DRAFT','PUBLISHED','ARCHIVED')),
 CONSTRAINT "Announcement_publication_check" CHECK (("status"='DRAFT' AND "publishedAt" IS NULL) OR ("status" IN ('PUBLISHED','ARCHIVED') AND "publishedAt" IS NOT NULL)),
 CONSTRAINT "Announcement_expiry_check" CHECK ("expiresAt" IS NULL OR "expiresAt">"createdAt")
);
CREATE INDEX "Announcement_tenant_status_published_idx" ON public."Announcement" ("organizationId","status","publishedAt" DESC);
CREATE INDEX "Announcement_tenant_expiry_idx" ON public."Announcement" ("organizationId","expiresAt");
ALTER TABLE public."Announcement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Announcement" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Announcement_tenant_isolation" ON public."Announcement" USING ("organizationId" = app_current_organization_id()) WITH CHECK ("organizationId" = app_current_organization_id());

CREATE TABLE public."Notification" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),"organizationId" uuid NOT NULL,"userId" uuid NOT NULL,"announcementId" uuid,
 "category" varchar(32) NOT NULL,"title" varchar(160) NOT NULL,"body" varchar(500) NOT NULL,"href" varchar(500),
 "dedupeKey" varchar(180),"readAt" timestamptz,"createdAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "Notification_tenant_id_key" UNIQUE ("organizationId","id"),
 CONSTRAINT "Notification_recipient_membership_fkey" FOREIGN KEY ("organizationId","userId") REFERENCES public."Membership"("organizationId","userId") ON DELETE CASCADE,
 CONSTRAINT "Notification_announcement_tenant_fkey" FOREIGN KEY ("organizationId","announcementId") REFERENCES public."Announcement"("organizationId","id") ON DELETE CASCADE,
 CONSTRAINT "Notification_category_check" CHECK ("category" IN ('ANNOUNCEMENT','MESSAGE','ATTENDANCE','GRADE','FINANCE','SYSTEM')),
 CONSTRAINT "Notification_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 160),
 CONSTRAINT "Notification_body_check" CHECK (length(btrim("body")) BETWEEN 1 AND 500),
 CONSTRAINT "Notification_href_check" CHECK ("href" IS NULL OR ("href" LIKE '/%' AND "href" NOT LIKE '//%')),
 CONSTRAINT "Notification_dedupe_key_check" CHECK ("dedupeKey" IS NULL OR length("dedupeKey") BETWEEN 1 AND 180),
 CONSTRAINT "Notification_read_check" CHECK ("readAt" IS NULL OR "readAt">="createdAt")
);
CREATE UNIQUE INDEX "Notification_tenant_user_dedupe_key" ON public."Notification" ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL;
CREATE INDEX "Notification_inbox_idx" ON public."Notification" ("organizationId","userId","createdAt" DESC);
CREATE INDEX "Notification_unread_idx" ON public."Notification" ("organizationId","userId","readAt") WHERE "readAt" IS NULL;
ALTER TABLE public."Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Notification" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Notification_tenant_isolation" ON public."Notification" USING ("organizationId" = app_current_organization_id()) WITH CHECK ("organizationId" = app_current_organization_id());
