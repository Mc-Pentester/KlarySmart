-- Foundation baseline. Prisma creates the relational schema; tenant isolation is enforced by RLS below.
CREATE OR REPLACE FUNCTION app_current_organization_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_organization_id', true), '')::uuid
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Organization','Campus','Membership','Device','SyncOperation','SyncChange','SyncCursor','AuditEvent'] LOOP
    EXECUTE format('ALTER TABLE "%s" ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE "%s" FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "%s_tenant_isolation" ON "%s" USING ("organizationId" = app_current_organization_id()) WITH CHECK ("organizationId" = app_current_organization_id())', t, t);
  END LOOP;
END $$;

-- Important: execute tenant-scoped work inside a transaction and set context with SET LOCAL.
-- Example: SELECT set_config('app.current_organization_id', '<validated-uuid>', true);
-- Runtime role must not own tables and must not have BYPASSRLS. Use a separate migration role.
