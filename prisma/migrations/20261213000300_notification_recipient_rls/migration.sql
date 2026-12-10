-- Notifications are private to the authenticated recipient at the database boundary.
-- The publishing API may insert for any verified recipient within the current tenant.
DROP POLICY IF EXISTS "Notification_tenant_isolation" ON public."Notification";

CREATE POLICY "Notification_recipient_select" ON public."Notification"
  FOR SELECT
  USING (
    "organizationId" = app_current_organization_id()
    AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

CREATE POLICY "Notification_tenant_insert" ON public."Notification"
  FOR INSERT
  WITH CHECK ("organizationId" = app_current_organization_id());

CREATE POLICY "Notification_recipient_update" ON public."Notification"
  FOR UPDATE
  USING (
    "organizationId" = app_current_organization_id()
    AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  )
  WITH CHECK (
    "organizationId" = app_current_organization_id()
    AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );
