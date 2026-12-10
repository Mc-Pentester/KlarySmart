CREATE TABLE public."ParentPortalLink" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "guardianId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'ACTIVE',
  "createdByUserId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "revokedAt" timestamptz,
  CONSTRAINT "ParentPortalLink_tenant_guardian_user_key" UNIQUE ("organizationId","guardianId","userId"),
  CONSTRAINT "ParentPortalLink_guardian_tenant_fkey" FOREIGN KEY ("organizationId","guardianId") REFERENCES public."Guardian"("organizationId","id") ON DELETE CASCADE,
  CONSTRAINT "ParentPortalLink_membership_tenant_fkey" FOREIGN KEY ("organizationId","userId") REFERENCES public."Membership"("organizationId","userId") ON DELETE CASCADE,
  CONSTRAINT "ParentPortalLink_creator_fkey" FOREIGN KEY ("createdByUserId") REFERENCES public."User"("id") ON DELETE RESTRICT,
  CONSTRAINT "ParentPortalLink_status_check" CHECK ("status" IN ('ACTIVE','REVOKED')),
  CONSTRAINT "ParentPortalLink_revocation_check" CHECK (("status"='ACTIVE' AND "revokedAt" IS NULL) OR ("status"='REVOKED' AND "revokedAt" IS NOT NULL))
);
CREATE INDEX "ParentPortalLink_tenant_user_status_idx" ON public."ParentPortalLink" ("organizationId","userId","status");
CREATE INDEX "ParentPortalLink_tenant_guardian_status_idx" ON public."ParentPortalLink" ("organizationId","guardianId","status");
ALTER TABLE public."ParentPortalLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ParentPortalLink" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ParentPortalLink_tenant_isolation" ON public."ParentPortalLink"
  USING ("organizationId" = app_current_organization_id())
  WITH CHECK ("organizationId" = app_current_organization_id());
