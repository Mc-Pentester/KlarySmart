-- SyncChange already receives tenant isolation in the foundation migration's
-- tenant-table loop. This migration makes the security invariant explicit and
-- durable without attempting to create the same policy a second time.
ALTER TABLE "SyncChange" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SyncChange" FORCE ROW LEVEL SECURITY;
