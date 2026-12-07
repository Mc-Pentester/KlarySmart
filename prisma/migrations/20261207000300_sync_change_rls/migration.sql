-- SyncChange contains tenant-owned change metadata and must never be globally readable.
ALTER TABLE "SyncChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SyncChange" FORCE ROW LEVEL SECURITY;

CREATE POLICY "SyncChange_tenant_isolation" ON "SyncChange"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());
