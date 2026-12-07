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

  IF NOT has_table_privilege('klarysmart_provisioner', 'public."User"', 'INSERT')
     OR has_table_privilege('klarysmart_provisioner', 'public."User"', 'SELECT')
     OR has_table_privilege('klarysmart_provisioner', 'public."PlatformOperator"', 'SELECT') THEN
    RAISE EXCEPTION 'Provisioner table grants are not least-privilege';
  END IF;

  IF NOT has_table_privilege('klarysmart_platform_admin', 'public."User"', 'SELECT')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'SELECT')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'INSERT')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'UPDATE')
     OR NOT has_table_privilege('klarysmart_platform_admin', 'public."PlatformOperator"', 'DELETE')
     OR has_table_privilege('klarysmart_platform_admin', 'public."User"', 'INSERT') THEN
    RAISE EXCEPTION 'Platform admin table grants are not least-privilege';
  END IF;
END
$$;
