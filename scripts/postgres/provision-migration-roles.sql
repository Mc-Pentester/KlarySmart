\set ON_ERROR_STOP on

-- Run as the database owner/DBA before prisma migrate deploy.
-- The migrator is a dedicated LOGIN account; its password is managed outside
-- this script. auth_definer is a NOLOGIN privilege container used only while
-- transferring ownership of SECURITY DEFINER functions.

DO $migration_roles$
DECLARE
  r record;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole,
         rolreplication, rolbypassrls
    INTO r
    FROM pg_roles
   WHERE rolname = 'klarysmart_migrator';

  IF NOT FOUND OR NOT r.rolcanlogin OR r.rolinherit OR r.rolsuper
     OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION
      'klarysmart_migrator must exist as LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
  END IF;

  SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole,
         rolreplication, rolbypassrls
    INTO r
    FROM pg_roles
   WHERE rolname = 'klarysmart_auth_definer';

  IF NOT FOUND OR r.rolcanlogin OR r.rolinherit OR r.rolsuper
     OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR NOT r.rolbypassrls THEN
    RAISE EXCEPTION
      'klarysmart_auth_definer must exist as NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS';
  END IF;

  IF pg_has_role('klarysmart_migrator', 'klarysmart_runtime', 'MEMBER')
     OR pg_has_role('klarysmart_migrator', 'klarysmart_provisioner', 'MEMBER')
     OR pg_has_role('klarysmart_migrator', 'klarysmart_platform_admin', 'MEMBER')
     OR pg_has_role('klarysmart_migrator', 'klarysmart_auth_service', 'MEMBER')
     OR pg_has_role('klarysmart_migrator', 'klarysmart_onboarding_service', 'MEMBER')
     OR pg_has_role('klarysmart_migrator', 'klarysmart_platform_service', 'MEMBER') THEN
    RAISE EXCEPTION 'Migrator must not be a member of application or privileged service roles';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_roles
     WHERE rolname IN ('klarysmart_runtime', 'klarysmart_auth_service',
                       'klarysmart_onboarding_service', 'klarysmart_platform_service')
       AND (pg_has_role(rolname, 'klarysmart_auth_definer', 'MEMBER')
            OR pg_has_role(rolname, 'klarysmart_migrator', 'MEMBER'))
  ) THEN
    RAISE EXCEPTION 'Application service roles must not be members of migration or auth_definer roles';
  END IF;
END
$migration_roles$;

-- PostgreSQL 16 membership options: the migrator may SET ROLE, but does not
-- inherit BYPASSRLS or any auth_definer privileges in ordinary statements.
GRANT klarysmart_auth_definer TO klarysmart_migrator
  WITH INHERIT FALSE, SET TRUE;

-- This grant is issued by the DBA/schema owner, not by the migrator itself.
-- WITH GRANT OPTION is required only for the temporary owner transfer in 002.
-- Both schema ACL entries are owned by pg_database_owner. This makes
-- the post-migration REVOKE deterministic and independent of the migrator.
SET ROLE pg_database_owner;
GRANT USAGE, CREATE ON SCHEMA public TO klarysmart_migrator
  WITH GRANT OPTION;
GRANT USAGE, CREATE ON SCHEMA public TO klarysmart_auth_definer;
RESET ROLE;

DO $migration_acl$
BEGIN
  IF NOT has_schema_privilege('klarysmart_migrator', 'public', 'USAGE')
     OR NOT has_schema_privilege('klarysmart_migrator', 'public', 'CREATE')
     OR NOT has_schema_privilege('klarysmart_auth_definer', 'public', 'USAGE')
     OR NOT has_schema_privilege('klarysmart_auth_definer', 'public', 'CREATE')
     OR NOT pg_has_role('klarysmart_migrator', 'klarysmart_auth_definer', 'MEMBER') THEN
    RAISE EXCEPTION 'Migration role contract was not established; public ACL=%',
      (SELECT nspacl FROM pg_namespace WHERE nspname = 'public');
  END IF;
END
$migration_acl$;

SELECT current_user AS provisioned_by,
       n.nspname,
       pg_get_userbyid(n.nspowner) AS schema_owner,
       n.nspacl,
       has_schema_privilege('klarysmart_migrator', n.oid, 'USAGE') AS migrator_usage,
       has_schema_privilege('klarysmart_migrator', n.oid, 'CREATE') AS migrator_create
  FROM pg_namespace n
 WHERE n.nspname = 'public';
