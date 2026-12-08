-- Bind every membership-role assignment to either a role from the same
-- organization or a global role. A plain roleId FK cannot enforce this because
-- it does not include the role's organization scope.

ALTER TABLE "Role" ADD COLUMN "scopeOrganizationId" UUID;
UPDATE "Role"
SET "scopeOrganizationId" = COALESCE(
  "organizationId", '00000000-0000-0000-0000-000000000000'::uuid
);
ALTER TABLE "Role" ALTER COLUMN "scopeOrganizationId" SET NOT NULL;
ALTER TABLE "Role"
  ADD CONSTRAINT "Role_scope_matches_organization_check"
  CHECK (
    "scopeOrganizationId" = COALESCE(
      "organizationId", '00000000-0000-0000-0000-000000000000'::uuid
    )
  );
CREATE UNIQUE INDEX "Role_scopeOrganizationId_id_key"
  ON "Role" ("scopeOrganizationId", "id");

ALTER TABLE "MembershipRole" ADD COLUMN "roleScopeOrganizationId" UUID;
UPDATE "MembershipRole" AS membership_role
SET "roleScopeOrganizationId" = role."scopeOrganizationId"
FROM "Role" AS role
WHERE role."id" = membership_role."roleId";
ALTER TABLE "MembershipRole"
  ALTER COLUMN "roleScopeOrganizationId" SET NOT NULL;
ALTER TABLE "MembershipRole"
  ADD CONSTRAINT "MembershipRole_role_scope_check"
  CHECK (
    "roleScopeOrganizationId" = "organizationId"
    OR "roleScopeOrganizationId" = '00000000-0000-0000-0000-000000000000'::uuid
  );

ALTER TABLE "MembershipRole"
  DROP CONSTRAINT "MembershipRole_roleId_fkey";
ALTER TABLE "MembershipRole"
  ADD CONSTRAINT "MembershipRole_roleScopeOrganizationId_roleId_fkey"
  FOREIGN KEY ("roleScopeOrganizationId", "roleId")
  REFERENCES "Role" ("scopeOrganizationId", "id")
  ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE INDEX "MembershipRole_roleScopeOrganizationId_roleId_idx"
  ON "MembershipRole" ("roleScopeOrganizationId", "roleId");

-- Keep the technical role scope derived from the actual tenant/global role.
CREATE FUNCTION public.klarysmart_set_role_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW."scopeOrganizationId" := COALESCE(
    NEW."organizationId", '00000000-0000-0000-0000-000000000000'::uuid
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Role_set_scope_before_write"
BEFORE INSERT OR UPDATE OF "organizationId"
ON "Role"
FOR EACH ROW EXECUTE FUNCTION public.klarysmart_set_role_scope();

-- The lookup is intentionally subject to Role RLS. A tenant can resolve its
-- own roles and the global catalog, but a foreign role resolves to no row and
-- cannot satisfy the composite foreign key.
CREATE FUNCTION public.klarysmart_set_membership_role_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  SELECT role."scopeOrganizationId"
    INTO NEW."roleScopeOrganizationId"
  FROM public."Role" AS role
  WHERE role."id" = NEW."roleId";

  IF NEW."roleScopeOrganizationId" IS NULL THEN
    RAISE EXCEPTION 'Role is not available in this organization scope'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "MembershipRole_set_role_scope_before_write"
BEFORE INSERT OR UPDATE OF "organizationId", "roleId"
ON "MembershipRole"
FOR EACH ROW EXECUTE FUNCTION public.klarysmart_set_membership_role_scope();
