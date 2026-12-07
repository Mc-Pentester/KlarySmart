-- User is a global identity shared by memberships, not a tenant-owned credential store.
-- Authentication credentials must be managed by a dedicated auth service/provider.
ALTER TABLE "User" DROP COLUMN "passwordHash";

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;

-- A user is visible only inside an organization where they have a membership.
CREATE POLICY "User_tenant_select" ON "User"
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."userId" = "User"."id"
        AND m."organizationId" = app_current_organization_id()
    )
  );

-- User creation is permitted to trusted server-side onboarding code only.
-- The runtime role must not be exposed to clients or used for direct browser access.
CREATE POLICY "User_server_insert" ON "User"
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "User_tenant_update" ON "User"
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."userId" = "User"."id"
        AND m."organizationId" = app_current_organization_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."userId" = "User"."id"
        AND m."organizationId" = app_current_organization_id()
    )
  );

CREATE POLICY "User_tenant_delete" ON "User"
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."userId" = "User"."id"
        AND m."organizationId" = app_current_organization_id()
    )
  );
