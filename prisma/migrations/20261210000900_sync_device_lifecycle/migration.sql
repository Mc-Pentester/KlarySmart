ALTER TABLE public."Device" ADD COLUMN "revokedAt" TIMESTAMP(3);
CREATE INDEX "Device_org_membership_active_idx"
  ON public."Device" ("organizationId", "membershipId")
  WHERE "revokedAt" IS NULL;
