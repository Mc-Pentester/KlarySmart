-- Privileged database roles are provisioned out-of-band by the database administrator.
-- They must be NOLOGIN/NOINHERIT roles and must never be granted to browser-facing roles.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_provisioner') THEN
    RAISE EXCEPTION 'Missing required database role: klarysmart_provisioner';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_platform_admin') THEN
    RAISE EXCEPTION 'Missing required database role: klarysmart_platform_admin';
  END IF;
END
$$;

-- Fail closed if a privileged role exists but is unsafe or misconfigured.
DO $$
DECLARE
  role_record record;
BEGIN
  FOR role_record IN
    SELECT rolname, rolcanlogin, rolinherit, rolsuper, rolbypassrls
    FROM pg_roles
    WHERE rolname IN ('klarysmart_provisioner', 'klarysmart_platform_admin')
  LOOP
    IF role_record.rolcanlogin OR role_record.rolinherit
       OR role_record.rolsuper OR role_record.rolbypassrls THEN
      RAISE EXCEPTION
        'Unsafe attributes on role %: expected NOLOGIN, NOINHERIT, NOSUPERUSER, NOBYPASSRLS',
        role_record.rolname;
    END IF;
  END LOOP;
END
$$;

-- Global identities are immutable to tenant runtime sessions. Creation is only
-- possible after an explicit SET ROLE to the separately-held provisioner role.
DROP POLICY IF EXISTS "User_server_insert" ON "User";
DROP POLICY IF EXISTS "User_tenant_update" ON "User";
DROP POLICY IF EXISTS "User_tenant_delete" ON "User";

CREATE POLICY "User_provisioner_insert" ON "User"
  FOR INSERT TO klarysmart_provisioner
  WITH CHECK (true);

CREATE POLICY "User_platform_admin_select" ON "User"
  FOR SELECT TO klarysmart_platform_admin
  USING (true);

-- Role catalog: all tenants may read global roles and permissions, but only
-- the owning tenant may mutate its own custom roles and role-permission links.
DROP POLICY IF EXISTS "Role_tenant_isolation" ON "Role";
CREATE POLICY "Role_read_scope" ON "Role"
  FOR SELECT
  USING ("organizationId" IS NULL OR "organizationId" = app_current_organization_id());
CREATE POLICY "Role_insert_tenant" ON "Role"
  FOR INSERT
  WITH CHECK ("organizationId" IS NOT NULL AND "organizationId" = app_current_organization_id());
CREATE POLICY "Role_update_tenant" ON "Role"
  FOR UPDATE
  USING ("organizationId" IS NOT NULL AND "organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" IS NOT NULL AND "organizationId" = app_current_organization_id());
CREATE POLICY "Role_delete_tenant" ON "Role"
  FOR DELETE
  USING ("organizationId" IS NOT NULL AND "organizationId" = app_current_organization_id());

ALTER TABLE "Permission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Permission" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Permission_catalog_read" ON "Permission"
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "RolePermission_tenant_isolation" ON "RolePermission";
CREATE POLICY "RolePermission_read_scope" ON "RolePermission"
  FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM "Role" r
    WHERE r."id" = "RolePermission"."roleId"
      AND (r."organizationId" IS NULL OR r."organizationId" = app_current_organization_id())
  ));
CREATE POLICY "RolePermission_insert_tenant" ON "RolePermission"
  FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM "Role" r
    WHERE r."id" = "RolePermission"."roleId"
      AND r."organizationId" IS NOT NULL
      AND r."organizationId" = app_current_organization_id()
  ));
CREATE POLICY "RolePermission_update_tenant" ON "RolePermission"
  FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM "Role" r
    WHERE r."id" = "RolePermission"."roleId"
      AND r."organizationId" = app_current_organization_id()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "Role" r
    WHERE r."id" = "RolePermission"."roleId"
      AND r."organizationId" = app_current_organization_id()
  ));
CREATE POLICY "RolePermission_delete_tenant" ON "RolePermission"
  FOR DELETE
  USING (EXISTS (
    SELECT 1 FROM "Role" r
    WHERE r."id" = "RolePermission"."roleId"
      AND r."organizationId" = app_current_organization_id()
  ));

-- A membership can receive only a global role or a role owned by that same
-- organization. Both sides of the relation are checked, not just the row's
-- organizationId supplied by the caller.
DROP POLICY IF EXISTS "MembershipRole_tenant_isolation" ON "MembershipRole";
CREATE POLICY "MembershipRole_read_scope" ON "MembershipRole"
  FOR SELECT
  USING (
    "organizationId" = app_current_organization_id()
    AND EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."id" = "MembershipRole"."membershipId"
        AND m."organizationId" = "MembershipRole"."organizationId"
    )
    AND EXISTS (
      SELECT 1 FROM "Role" r
      WHERE r."id" = "MembershipRole"."roleId"
        AND (r."organizationId" IS NULL OR r."organizationId" = "MembershipRole"."organizationId")
    )
  );
CREATE POLICY "MembershipRole_insert_scope" ON "MembershipRole"
  FOR INSERT
  WITH CHECK (
    "organizationId" = app_current_organization_id()
    AND EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."id" = "MembershipRole"."membershipId"
        AND m."organizationId" = "MembershipRole"."organizationId"
    )
    AND EXISTS (
      SELECT 1 FROM "Role" r
      WHERE r."id" = "MembershipRole"."roleId"
        AND (r."organizationId" IS NULL OR r."organizationId" = "MembershipRole"."organizationId")
    )
  );
CREATE POLICY "MembershipRole_update_scope" ON "MembershipRole"
  FOR UPDATE
  USING (
    "organizationId" = app_current_organization_id()
    AND EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."id" = "MembershipRole"."membershipId"
        AND m."organizationId" = "MembershipRole"."organizationId"
    )
    AND EXISTS (
      SELECT 1 FROM "Role" r
      WHERE r."id" = "MembershipRole"."roleId"
        AND (r."organizationId" IS NULL OR r."organizationId" = "MembershipRole"."organizationId")
    )
  )
  WITH CHECK (
    "organizationId" = app_current_organization_id()
    AND EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."id" = "MembershipRole"."membershipId"
        AND m."organizationId" = "MembershipRole"."organizationId"
    )
    AND EXISTS (
      SELECT 1 FROM "Role" r
      WHERE r."id" = "MembershipRole"."roleId"
        AND (r."organizationId" IS NULL OR r."organizationId" = "MembershipRole"."organizationId")
    )
  );
CREATE POLICY "MembershipRole_delete_scope" ON "MembershipRole"
  FOR DELETE
  USING (
    "organizationId" = app_current_organization_id()
    AND EXISTS (
      SELECT 1 FROM "Membership" m
      WHERE m."id" = "MembershipRole"."membershipId"
        AND m."organizationId" = "MembershipRole"."organizationId"
    )
    AND EXISTS (
      SELECT 1 FROM "Role" r
      WHERE r."id" = "MembershipRole"."roleId"
        AND (r."organizationId" IS NULL OR r."organizationId" = "MembershipRole"."organizationId")
    )
  );

-- Platform operators are global principals, not tenant members. Only the
-- separately provisioned platform-admin database role can manage this table.
ALTER TABLE "PlatformOperator" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformOperator" FORCE ROW LEVEL SECURITY;
CREATE POLICY "PlatformOperator_admin_only" ON "PlatformOperator"
  FOR ALL TO klarysmart_platform_admin
  USING (true)
  WITH CHECK (true);

COMMENT ON POLICY "User_provisioner_insert" ON "User" IS
  'Only the isolated provisioning DB role may create global identities.';
COMMENT ON POLICY "PlatformOperator_admin_only" ON "PlatformOperator" IS
  'Only the isolated platform administration DB role may manage platform operators.';
