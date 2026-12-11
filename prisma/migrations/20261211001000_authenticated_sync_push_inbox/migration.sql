CREATE TABLE public."SyncInboxOperation" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "deviceId" UUID NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "aggregateType" VARCHAR(64) NOT NULL,
  "aggregateId" UUID NOT NULL,
  "sequence" INTEGER NOT NULL,
  "baseVersion" INTEGER NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "SyncOperationStatus" NOT NULL DEFAULT 'PENDING',
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SyncInboxOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SyncInboxOperation_organizationId_id_key" UNIQUE ("organizationId", "id"),
  CONSTRAINT "SyncInboxOperation_organizationId_deviceId_idempotencyKey_key" UNIQUE ("organizationId", "deviceId", "idempotencyKey"),
  CONSTRAINT "SyncInboxOperation_organizationId_aggregateType_aggregateId_sequence_key" UNIQUE ("organizationId", "aggregateType", "aggregateId", "sequence"),
  CONSTRAINT "SyncInboxOperation_sequence_positive" CHECK ("sequence" > 0),
  CONSTRAINT "SyncInboxOperation_base_version_nonnegative" CHECK ("baseVersion" >= 0),
  CONSTRAINT "SyncInboxOperation_idempotency_length" CHECK (length("idempotencyKey") = 36),
  CONSTRAINT "SyncInboxOperation_aggregate_type_format" CHECK ("aggregateType" ~ '^[a-z][a-z0-9_.-]*$'),
  CONSTRAINT "SyncInboxOperation_payload_object" CHECK (jsonb_typeof("payload") = 'object'),
  CONSTRAINT "SyncInboxOperation_payload_hash_hex" CHECK (length("payloadHash") = 64 AND "payloadHash" ~ '^[0-9a-f]+$'),
  CONSTRAINT "SyncInboxOperation_organization_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE CASCADE,
  CONSTRAINT "SyncInboxOperation_device_fkey" FOREIGN KEY ("organizationId", "deviceId") REFERENCES public."Device"("organizationId", "id") ON DELETE CASCADE
);
CREATE INDEX "SyncInboxOperation_org_status_received_idx" ON public."SyncInboxOperation" ("organizationId", "status", "receivedAt");
CREATE INDEX "SyncInboxOperation_org_device_received_idx" ON public."SyncInboxOperation" ("organizationId", "deviceId", "receivedAt");
ALTER TABLE public."SyncInboxOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SyncInboxOperation" FORCE ROW LEVEL SECURITY;
CREATE POLICY "SyncInboxOperation_tenant_isolation" ON public."SyncInboxOperation"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());
