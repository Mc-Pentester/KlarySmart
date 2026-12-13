-- Additive guardian profile and per-student legal/safety authorizations.
-- Existing Guardian and StudentGuardian rows are preserved; all new fields are optional
-- or have safe false defaults so the migration does not require backfilling personal data.
ALTER TABLE public."Guardian"
  ADD COLUMN "addressLine1" varchar(160),
  ADD COLUMN "addressLine2" varchar(160),
  ADD COLUMN "city" varchar(100),
  ADD COLUMN "region" varchar(100),
  ADD COLUMN "postalCode" varchar(24),
  ADD COLUMN "countryCode" varchar(2),
  ADD COLUMN "occupation" varchar(120),
  ADD COLUMN "preferredLanguage" varchar(16);

ALTER TABLE public."StudentGuardian"
  ALTER COLUMN "relationship" TYPE varchar(80),
  ADD COLUMN "isLegalGuardian" boolean NOT NULL DEFAULT false,
  ADD COLUMN "hasCustody" boolean NOT NULL DEFAULT false,
  ADD COLUMN "canPickup" boolean NOT NULL DEFAULT false,
  ADD COLUMN "isEmergencyContact" boolean NOT NULL DEFAULT false,
  ADD COLUMN "emergencyPriority" integer;

ALTER TABLE public."StudentGuardian"
  ADD CONSTRAINT "StudentGuardian_emergency_priority_check"
  CHECK (
    ("isEmergencyContact" = false AND "emergencyPriority" IS NULL)
    OR ("isEmergencyContact" = true AND ("emergencyPriority" IS NULL OR "emergencyPriority" BETWEEN 1 AND 20))
  );

CREATE INDEX "Guardian_tenant_phone_idx" ON public."Guardian" ("organizationId", "phone");
CREATE INDEX "Guardian_tenant_email_idx" ON public."Guardian" ("organizationId", "email");
CREATE INDEX "StudentGuardian_emergency_lookup_idx"
  ON public."StudentGuardian" ("organizationId", "studentId", "isEmergencyContact", "emergencyPriority");
