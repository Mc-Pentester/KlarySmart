CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE','SUSPENDED','ARCHIVED');
CREATE TYPE "MembershipStatus" AS ENUM ('INVITED','ACTIVE','SUSPENDED','LEFT');
CREATE TYPE "DevicePlatform" AS ENUM ('WEB','ANDROID','IOS','WINDOWS','LINUX');
CREATE TYPE "SyncOperationType" AS ENUM ('PUSH','PULL');
CREATE TYPE "SyncOperationStatus" AS ENUM ('PENDING','PROCESSING','COMPLETED','FAILED');

CREATE TABLE "Organization" (
  "id" UUID PRIMARY KEY, "name" TEXT NOT NULL, "slug" TEXT NOT NULL UNIQUE,
  "countryCode" VARCHAR(2) NOT NULL DEFAULT 'HT', "currency" VARCHAR(3) NOT NULL DEFAULT 'HTG',
  "timezone" TEXT NOT NULL DEFAULT 'America/Port-au-Prince',
  "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "Campus" (
  "id" UUID PRIMARY KEY, "organizationId" UUID NOT NULL, "name" TEXT NOT NULL, "code" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Campus_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE,
  CONSTRAINT "Campus_org_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "Campus_org_code_key" UNIQUE ("organizationId","code")
);
CREATE INDEX "Campus_organizationId_idx" ON "Campus"("organizationId");

CREATE TABLE "User" (
  "id" UUID PRIMARY KEY, "email" TEXT NOT NULL UNIQUE, "displayName" TEXT NOT NULL,
  "passwordHash" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "Membership" (
  "id" UUID PRIMARY KEY, "organizationId" UUID NOT NULL, "userId" UUID NOT NULL,
  "status" "MembershipStatus" NOT NULL DEFAULT 'INVITED', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Membership_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE,
  CONSTRAINT "Membership_user_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,
  CONSTRAINT "Membership_org_id_key" UNIQUE ("organizationId","id"),
  CONSTRAINT "Membership_org_user_key" UNIQUE ("organizationId","userId")
);
CREATE INDEX "Membership_organizationId_idx" ON "Membership"("organizationId");

CREATE TABLE "Permission" ("id" UUID PRIMARY KEY, "key" TEXT NOT NULL UNIQUE, "description" TEXT NOT NULL);
CREATE TABLE "Role" ("id" UUID PRIMARY KEY, "organizationId" UUID, "key" TEXT NOT NULL, "name" TEXT NOT NULL);
CREATE UNIQUE INDEX "Role_organizationId_key_key" ON "Role"("organizationId","key");
CREATE TABLE "RolePermission" (
  "roleId" UUID NOT NULL, "permissionId" UUID NOT NULL, PRIMARY KEY ("roleId","permissionId"),
  FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE,
  FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE
);
CREATE TABLE "MembershipRole" (
  "organizationId" UUID NOT NULL, "membershipId" UUID NOT NULL, "roleId" UUID NOT NULL,
  PRIMARY KEY ("organizationId","membershipId","roleId"),
  FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership"("organizationId","id") ON DELETE CASCADE,
  FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE
);
CREATE TABLE "PlatformOperator" (
  "id" UUID PRIMARY KEY, "userId" UUID NOT NULL UNIQUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Device" (
  "id" UUID PRIMARY KEY, "organizationId" UUID NOT NULL, "membershipId" UUID NOT NULL,
  "deviceKey" TEXT NOT NULL, "platform" "DevicePlatform" NOT NULL, "lastSeenAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE,
  FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership"("organizationId","id") ON DELETE CASCADE,
  UNIQUE ("organizationId","id"), UNIQUE ("organizationId","deviceKey")
);
CREATE INDEX "Device_org_membership_idx" ON "Device"("organizationId","membershipId");

CREATE TABLE "SyncOperation" (
  "id" UUID PRIMARY KEY, "organizationId" UUID NOT NULL, "deviceId" UUID NOT NULL,
  "idempotencyKey" TEXT NOT NULL, "payloadHash" TEXT NOT NULL,
  "operationType" "SyncOperationType" NOT NULL, "status" "SyncOperationStatus" NOT NULL DEFAULT 'PENDING',
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "completedAt" TIMESTAMP(3),
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE,
  FOREIGN KEY ("organizationId","deviceId") REFERENCES "Device"("organizationId","id") ON DELETE CASCADE,
  UNIQUE ("organizationId","id"), UNIQUE ("organizationId","idempotencyKey")
);
CREATE INDEX "SyncOperation_org_status_received_idx" ON "SyncOperation"("organizationId","status","receivedAt");

CREATE TABLE "SyncChange" (
  "id" UUID PRIMARY KEY, "organizationId" UUID NOT NULL, "operationId" UUID NOT NULL,
  "entityType" TEXT NOT NULL, "entityId" TEXT NOT NULL, "changeVersion" INTEGER NOT NULL,
  "metadata" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId","operationId") REFERENCES "SyncOperation"("organizationId","id") ON DELETE CASCADE
);
CREATE INDEX "SyncChange_org_entity_idx" ON "SyncChange"("organizationId","entityType","entityId");

CREATE TABLE "SyncCursor" (
  "id" UUID PRIMARY KEY, "organizationId" UUID NOT NULL, "deviceId" UUID NOT NULL,
  "cursor" TEXT NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE,
  FOREIGN KEY ("organizationId","deviceId") REFERENCES "Device"("organizationId","id") ON DELETE CASCADE,
  UNIQUE ("organizationId","deviceId")
);
CREATE INDEX "SyncCursor_organizationId_idx" ON "SyncCursor"("organizationId");

CREATE TABLE "AuditEvent" (
  "id" UUID PRIMARY KEY, "organizationId" UUID NOT NULL, "actorUserId" UUID,
  "action" TEXT NOT NULL, "entityType" TEXT NOT NULL, "entityId" TEXT,
  "metadata" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE
);
CREATE INDEX "AuditEvent_org_created_idx" ON "AuditEvent"("organizationId","createdAt");
CREATE INDEX "AuditEvent_org_actor_idx" ON "AuditEvent"("organizationId","actorUserId");

CREATE OR REPLACE FUNCTION app_current_organization_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_organization_id', true), '')::uuid
$$;

ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Organization" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Organization_tenant_isolation" ON "Organization"
  USING ("id" = app_current_organization_id()) WITH CHECK ("id" = app_current_organization_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Campus','Membership','Device','SyncOperation','SyncChange','SyncCursor','AuditEvent'] LOOP
    EXECUTE format('ALTER TABLE "%s" ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE "%s" FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "%s_tenant_isolation" ON "%s" USING ("organizationId" = app_current_organization_id()) WITH CHECK ("organizationId" = app_current_organization_id())', t, t);
  END LOOP;
END $$;

-- Tenant context must be set transaction-locally by trusted server code:
-- SELECT set_config('app.current_organization_id', '<validated-uuid>', true);
-- Runtime role must not own tables and must not have BYPASSRLS; use a separate migration role.

ALTER TABLE "MembershipRole" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MembershipRole" FORCE ROW LEVEL SECURITY;
CREATE POLICY "MembershipRole_tenant_isolation" ON "MembershipRole"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());

ALTER TABLE "Role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Role" FORCE ROW LEVEL SECURITY;
CREATE POLICY "Role_tenant_isolation" ON "Role"
  USING ("organizationId" IS NULL OR "organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" IS NULL OR "organizationId" = app_current_organization_id());

ALTER TABLE "RolePermission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RolePermission" FORCE ROW LEVEL SECURITY;
CREATE POLICY "RolePermission_tenant_isolation" ON "RolePermission"
  USING (EXISTS (SELECT 1 FROM "Role" r WHERE r."id" = "roleId"
                 AND (r."organizationId" IS NULL OR r."organizationId" = app_current_organization_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM "Role" r WHERE r."id" = "roleId"
                      AND (r."organizationId" IS NULL OR r."organizationId" = app_current_organization_id())));
