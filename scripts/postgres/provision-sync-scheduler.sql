\set ON_ERROR_STOP on

-- A dedicated login may enumerate active tenant IDs only through one narrow function.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'klarysmart_sync_scheduler') THEN
    CREATE ROLE klarysmart_sync_scheduler
      LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

DO $$
DECLARE r record;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
    INTO r FROM pg_roles WHERE rolname = 'klarysmart_sync_scheduler';
  IF NOT FOUND OR NOT r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolcreatedb
     OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION 'Unsafe attributes on klarysmart_sync_scheduler';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.list_active_sync_organizations()
RETURNS TABLE ("id" UUID)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT organization."id"
  FROM public."Organization" AS organization
  WHERE organization."status" = 'ACTIVE'::public."OrganizationStatus"
  ORDER BY organization."id"
$$;
GRANT USAGE ON SCHEMA public TO klarysmart_sync_scheduler;
REVOKE ALL ON FUNCTION public.list_active_sync_organizations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_active_sync_organizations() TO klarysmart_sync_scheduler;
