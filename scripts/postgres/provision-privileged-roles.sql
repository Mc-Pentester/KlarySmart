\set ON_ERROR_STOP on

\if :{?onboarding_service_role}
\else
  \echo 'Required psql variable missing: onboarding_service_role'
  \quit 2
\endif
\if :{?platform_service_role}
\else
  \echo 'Required psql variable missing: platform_service_role'
  \quit 2
\endif
\if :{?auth_service_role}
\else
  \echo 'Required psql variable missing: auth_service_role'
  \quit 2
\endif

-- Create non-login privilege containers. They are never used as connection roles.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_provisioner') THEN
    CREATE ROLE klarysmart_provisioner
      NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_platform_admin') THEN
    CREATE ROLE klarysmart_platform_admin
      NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_auth_definer') THEN
    CREATE ROLE klarysmart_auth_definer
      NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
  END IF;
END
$$;

-- Fail closed if an existing role has unsafe attributes.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb,
           rolcreaterole, rolreplication, rolbypassrls
    FROM pg_roles
    WHERE rolname IN ('klarysmart_provisioner', 'klarysmart_platform_admin', 'klarysmart_auth_definer')
  LOOP
    IF r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolcreatedb
       OR r.rolcreaterole OR r.rolreplication
       OR (r.rolname <> 'klarysmart_auth_definer' AND r.rolbypassrls)
       OR (r.rolname = 'klarysmart_auth_definer' AND NOT r.rolbypassrls) THEN
      RAISE EXCEPTION 'Unsafe attributes on privileged role %', r.rolname;
    END IF;
  END LOOP;
END
$$;

-- Service login roles must already exist and must be distinct from one another.
SELECT COALESCE((SELECT rolcanlogin FROM pg_roles WHERE rolname = :'onboarding_service_role'), false)
  AS onboarding_login \gset
\if :onboarding_login
\else
  \echo 'onboarding_service_role must name an existing LOGIN role'
  \quit 2
\endif

SELECT COALESCE((SELECT rolcanlogin FROM pg_roles WHERE rolname = :'platform_service_role'), false)
  AS platform_login \gset
\if :platform_login
\else
  \echo 'platform_service_role must name an existing LOGIN role'
  \quit 2
\endif

SELECT (:'onboarding_service_role' <> :'platform_service_role' AND :'auth_service_role' <> :'platform_service_role' AND :'auth_service_role' <> :'onboarding_service_role') AS services_are_distinct \gset
\if :services_are_distinct
\else
  \echo 'Onboarding, platform and authentication service roles must be different'
  \quit 2
\endif

BEGIN;

GRANT USAGE ON SCHEMA public TO klarysmart_provisioner, klarysmart_platform_admin;

-- Initial school creation is one tenant-scoped transaction. The provisioner
-- may create the organization and its first membership, plus the global user
-- identity. It cannot modify or delete any of those records.
GRANT SELECT, INSERT ON TABLE public."Organization", public."Membership"
  TO klarysmart_provisioner;
GRANT INSERT ON TABLE public."User" TO klarysmart_provisioner;
GRANT INSERT ON TABLE public."AuthCredential" TO klarysmart_provisioner;

GRANT SELECT ON TABLE public."User" TO klarysmart_platform_admin;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public."PlatformOperator" TO klarysmart_platform_admin;

-- PostgreSQL 16+: service logins may SET ROLE, but do not inherit these
-- privileges automatically. Keep each login dedicated to its one service.
GRANT klarysmart_provisioner TO :"onboarding_service_role"
  WITH INHERIT FALSE, SET TRUE;
GRANT klarysmart_platform_admin TO :"platform_service_role"
  WITH INHERIT FALSE, SET TRUE;

SELECT COALESCE((
  SELECT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreatedb
    AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls
  FROM pg_roles WHERE rolname = :'auth_service_role'
), false) AS auth_login_safe \gset
\if :auth_login_safe
\else
  \echo 'auth_service_role must be a restricted LOGIN role'
  \quit 2
\endif

-- This script runs after prisma migrate deploy as the DBA. The auth
-- definer needed temporary CREATE on public while the migration batch was
-- assigning function ownership; it no longer needs schema-creation rights.
-- The schema grantor is pg_database_owner (the PostgreSQL 16+ default
-- owner of public). Assume that role so REVOKE uses the original grantor.
SET ROLE pg_database_owner;
REVOKE CREATE ON SCHEMA public FROM klarysmart_auth_definer;
RESET ROLE;

DO $post_migration_acl$
BEGIN
  IF has_schema_privilege('klarysmart_auth_definer', 'public', 'CREATE')
     OR NOT has_schema_privilege('klarysmart_auth_definer', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'auth_definer must retain USAGE but not CREATE on schema public after provisioning';
  END IF;
  IF NOT has_schema_privilege('klarysmart_migrator', 'public', 'USAGE')
     OR NOT has_schema_privilege('klarysmart_migrator', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Migrator must retain USAGE/CREATE on schema public for future migrations';
  END IF;
END
$post_migration_acl$;

COMMIT;

\echo 'Privileged KlarySmart roles provisioned. auth_definer CREATE revoked; migrator ACL preserved.'
