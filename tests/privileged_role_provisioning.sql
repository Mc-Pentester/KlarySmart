DO $$
DECLARE
  onboarding_oid oid;
  platform_oid oid;
  onboarding_login oid;
  platform_login oid;
BEGIN
  SELECT oid INTO onboarding_oid FROM pg_roles WHERE rolname = 'klarysmart_provisioner';
  SELECT oid INTO platform_oid FROM pg_roles WHERE rolname = 'klarysmart_platform_admin';
  SELECT oid INTO onboarding_login FROM pg_roles WHERE rolname = 'klarysmart_onboarding_service';
  SELECT oid INTO platform_login FROM pg_roles WHERE rolname = 'klarysmart_platform_service';

  IF onboarding_oid IS NULL OR platform_oid IS NULL
     OR onboarding_login IS NULL OR platform_login IS NULL THEN
    RAISE EXCEPTION 'Expected privileged and service roles are missing';
  END IF;

  IF has_schema_privilege('klarysmart_auth_definer', 'public', 'CREATE')
     OR NOT has_schema_privilege('klarysmart_auth_definer', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'auth_definer must retain USAGE but not CREATE on public after migrations';
  END IF;
  IF NOT has_schema_privilege('klarysmart_migrator', 'public', 'USAGE')
     OR NOT has_schema_privilege('klarysmart_migrator', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'migrator must retain USAGE/CREATE on public for future migrations';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_policy
     WHERE polname IN (
       'Permission_catalog_migration_insert',
       'Role_migration_seed_select',
       'RolePermission_migration_seed_insert'
     )
  ) THEN
    RAISE EXCEPTION 'Temporary migration RLS policies must not survive the migration batch';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE roleid = onboarding_oid AND member = onboarding_login
      AND NOT inherit_option AND set_option
  ) THEN
    RAISE EXCEPTION 'Onboarding service membership must be SET ROLE only';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE roleid = platform_oid AND member = platform_login
      AND NOT inherit_option AND set_option
  ) THEN
    RAISE EXCEPTION 'Platform service membership must be SET ROLE only';
  END IF;

  IF pg_has_role('klarysmart_onboarding_service', 'klarysmart_platform_admin', 'MEMBER')
     OR pg_has_role('klarysmart_platform_service', 'klarysmart_provisioner', 'MEMBER') THEN
    RAISE EXCEPTION 'Service roles must not cross-inherit privileged roles';
  END IF;

  IF NOT has_table_privilege('klarysmart_provisioner', 'public."Organization"', 'SELECT')
     OR NOT has_table_privilege('klarysmart_provisioner', 'public."Organization"', 'INSERT')
     OR NOT has_table_privilege('klarysmart_provisioner', 'public."Membership"', 'SELECT')
     OR NOT has_table_privilege('klarysmart_provisioner', 'public."Membership"', 'INSERT')
     OR has_table_privilege('klarysmart_provisioner', 'public."Organization"', 'UPDATE')
     OR has_table_privilege('klarysmart_provisioner', 'public."Organization"', 'DELETE')
     OR has_table_privilege('klarysmart_provisioner', 'public."Membership"', 'UPDATE')
     OR has_table_privilege('klarysmart_provisioner', 'public."Membership"', 'DELETE')
     OR NOT has_table_privilege('klarysmart_provisioner', 'public."User"', 'INSERT')
     OR NOT has_table_privilege('klarysmart_provisioner', 'public."AuthCredential"', 'INSERT')
     OR has_table_privilege('klarysmart_provisioner', 'public."AuthCredential"', 'SELECT')
     OR has_table_privilege('klarysmart_provisioner', 'public."AuthCredential"', 'UPDATE')
     OR has_table_privilege('klarysmart_provisioner', 'public."AuthCredential"', 'DELETE')
     OR has_table_privilege('klarysmart_provisioner', 'public."User"', 'SELECT')
     OR has_table_privilege('klarysmart_provisioner', 'public."User"', 'UPDATE')
     OR has_table_privilege('klarysmart_provisioner', 'public."User"', 'DELETE')
     OR has_table_privilege('klarysmart_provisioner', 'public."PlatformOperator"', 'SELECT') THEN
    RAISE EXCEPTION 'Provisioner table grants are not least-privilege';
  END IF;

  IF NOT has_table_privilege('klarysmart_platform_admin', 'public."User"', 'SELECT')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'SELECT')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'INSERT')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'UPDATE')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'DELETE')
     OR has_table_privilege('klarysmart_platform_admin', 'public."User"', 'INSERT')
     OR has_table_privilege('klarysmart_platform_admin', 'public."Organization"', 'INSERT')
     OR has_table_privilege('klarysmart_platform_admin', 'public."Membership"', 'INSERT') THEN
    RAISE EXCEPTION 'Platform admin table grants are not least-privilege';
  END IF;
END
$$;

-- Exercise the real initial-school transaction under the dedicated service
-- identity and the explicit NOLOGIN provisioner role.
BEGIN;
SET LOCAL ROLE klarysmart_onboarding_service;
SET LOCAL ROLE klarysmart_provisioner;
SELECT pg_advisory_xact_lock(73194721003811);
DO $onboarding_claim$ BEGIN
  IF NOT public.onboarding_claim_initial_setup() THEN
    RAISE EXCEPTION 'Initial onboarding claim should be available in the empty CI database';
  END IF;
END $onboarding_claim$;
SELECT set_config('app.current_organization_id', '81000000-0000-4000-8000-000000000001', true);

INSERT INTO "Organization" ("id", "name", "slug", "updatedAt")
VALUES ('81000000-0000-4000-8000-000000000001', 'Provisioning Test', 'provisioning-test', now());
INSERT INTO "User" ("id", "email", "displayName")
VALUES ('82000000-0000-4000-8000-000000000001', 'provisioning-test@example.invalid', 'Initial Admin');
INSERT INTO "Membership" ("id", "organizationId", "userId", "status")
VALUES ('83000000-0000-4000-8000-000000000001',
        '81000000-0000-4000-8000-000000000001',
        '82000000-0000-4000-8000-000000000001',
        'ACTIVE');
INSERT INTO public."AuthCredential" ("userId", "passwordHash")
VALUES ('82000000-0000-4000-8000-000000000001', 'scrypt-ci-test-hash');
DO $onboarding_claim$ BEGIN
  IF public.onboarding_claim_initial_setup() THEN
    RAISE EXCEPTION 'Initial onboarding claim remained available after organization creation';
  END IF;
END $onboarding_claim$;

DO $$
BEGIN
  IF (SELECT count(*) FROM "Organization"
      WHERE "id" = '81000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'Provisioner could not verify the new organization';
  END IF;
  IF (SELECT count(*) FROM "Membership"
      WHERE "id" = '83000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'Provisioner could not verify the initial membership';
  END IF;
END
$$;
ROLLBACK;
