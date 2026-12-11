-- Phase 12: make the operation intent explicit and durable in the inbox.
-- Existing queued operations were create-only; preserve their meaning.
ALTER TABLE public."SyncInboxOperation"
  ADD COLUMN "operationKind" varchar(8) NOT NULL DEFAULT 'CREATE';

ALTER TABLE public."SyncInboxOperation"
  ADD CONSTRAINT "SyncInboxOperation_operationKind_check"
  CHECK ("operationKind" IN ('CREATE', 'UPDATE', 'DELETE'));

ALTER TABLE public."SyncInboxOperation"
  ADD CONSTRAINT "SyncInboxOperation_operation_version_check"
  CHECK (
    ("operationKind" = 'CREATE' AND "baseVersion" = 0 AND "sequence" = 1)
    OR
    ("operationKind" IN ('UPDATE', 'DELETE') AND "baseVersion" >= 1 AND "sequence" = "baseVersion" + 1)
  );
