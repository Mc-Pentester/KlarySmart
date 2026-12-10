CREATE TABLE public."NotificationPreference" (
"organizationId" uuid NOT NULL REFERENCES public."Organization"("id") ON DELETE CASCADE,
"userId" uuid NOT NULL,
"announcements" boolean NOT NULL DEFAULT true,
"attendance" boolean NOT NULL DEFAULT true,
"grades" boolean NOT NULL DEFAULT true,
"finance" boolean NOT NULL DEFAULT true,
"system" boolean NOT NULL DEFAULT true,
"createdAt" timestamptz NOT NULL DEFAULT now(),
"updatedAt" timestamptz NOT NULL DEFAULT now(),
PRIMARY KEY ("organizationId","userId"));
ALTER TABLE public."NotificationPreference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."NotificationPreference" FORCE ROW LEVEL SECURITY;
CREATE POLICY "NotificationPreference_recipient" ON public."NotificationPreference"
USING ("organizationId"=app_current_organization_id() AND "userId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid)
WITH CHECK ("organizationId"=app_current_organization_id() AND "userId"=NULLIF(current_setting('app.current_user_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON public."NotificationPreference" TO klarysmart_runtime;
