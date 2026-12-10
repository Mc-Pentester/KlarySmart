CREATE TABLE public."StudentPortalLink" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "studentId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "createdByUserId" uuid NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'ACTIVE',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "revokedAt" timestamptz,
  CONSTRAINT "StudentPortalLink_tenant_student_user_key" UNIQUE ("organizationId","studentId","userId"),
  CONSTRAINT "StudentPortalLink_student_tenant_fkey" FOREIGN KEY ("organizationId","studentId") REFERENCES public."Student"("organizationId","id") ON DELETE CASCADE,
  CONSTRAINT "StudentPortalLink_membership_tenant_fkey" FOREIGN KEY ("organizationId","userId") REFERENCES public."Membership"("organizationId","userId") ON DELETE CASCADE,
  CONSTRAINT "StudentPortalLink_creator_fkey" FOREIGN KEY ("createdByUserId") REFERENCES public."User"("id") ON DELETE RESTRICT,
  CONSTRAINT "StudentPortalLink_status_check" CHECK ("status" IN ('ACTIVE','REVOKED')),
  CONSTRAINT "StudentPortalLink_revocation_check" CHECK (("status"='ACTIVE' AND "revokedAt" IS NULL) OR ("status"='REVOKED' AND "revokedAt" IS NOT NULL))
);
CREATE INDEX "StudentPortalLink_tenant_user_status_idx" ON public."StudentPortalLink" ("organizationId","userId","status");
CREATE INDEX "StudentPortalLink_tenant_student_status_idx" ON public."StudentPortalLink" ("organizationId","studentId","status");
ALTER TABLE public."StudentPortalLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StudentPortalLink" FORCE ROW LEVEL SECURITY;
CREATE POLICY "StudentPortalLink_tenant_isolation" ON public."StudentPortalLink"
 USING ("organizationId" = app_current_organization_id())
 WITH CHECK ("organizationId" = app_current_organization_id());
