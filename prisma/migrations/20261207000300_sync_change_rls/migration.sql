-- SyncChange already receives tenant isolation in the foundation migration's tenant-table loop.
-- Keep RLS enabled and forced here without creating the same policy twice.
ALTER TABLE "SyncChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SyncChange" FORCE ROW LEVEL SECURITY;
