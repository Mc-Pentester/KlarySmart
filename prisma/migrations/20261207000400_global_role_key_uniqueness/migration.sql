-- PostgreSQL UNIQUE indexes treat NULL values as distinct by default.
-- The composite tenant index therefore does not prevent duplicate global roles.
-- Keep tenant-scoped uniqueness from Role_organizationId_key_key and enforce
-- global catalog key uniqueness separately.
CREATE UNIQUE INDEX "Role_global_key_key"
  ON "Role" ("key")
  WHERE "organizationId" IS NULL;
