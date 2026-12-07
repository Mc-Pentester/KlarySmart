-- Executed by CI against a disposable PostgreSQL database after migrations.
-- The CI database owner creates a non-owner role to prove FORCE ROW LEVEL SECURITY.
BEGIN;

CREATE ROLE klarysmart_rls_test NOLOGIN;
GRANT USAGE ON SCHEMA public TO klarysmart_rls_test;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "Organization", "Campus", "User", "Membership"
  TO klarysmart_rls_test;

SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000001', true);
INSERT INTO "Organization" ("id", "name", "slug", "updatedAt")
VALUES ('10000000-0000-4000-8000-000000000001', 'School A', 'school-a', now());
INSERT INTO "Campus" ("id", "organizationId", "name", "code")
VALUES ('20000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001', 'Campus A', 'A');

SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000002', true);
INSERT INTO "Organization" ("id", "name", "slug", "updatedAt")
VALUES ('10000000-0000-4000-8000-000000000002', 'School B', 'school-b', now());
INSERT INTO "Campus" ("id", "organizationId", "name", "code")
VALUES ('20000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000002', 'Campus B', 'B');

INSERT INTO "User" ("id", "email", "displayName")
VALUES ('30000000-0000-4000-8000-000000000001', 'shared@example.invalid', 'Shared user');

SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000001', true);
INSERT INTO "Membership" ("id", "organizationId", "userId")
VALUES ('40000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000001');

SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000002', true);
INSERT INTO "Membership" ("id", "organizationId", "userId")
VALUES ('40000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000002',
        '30000000-0000-4000-8000-000000000001');

SET LOCAL ROLE klarysmart_rls_test;
SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000001', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM "Organization") <> 1 THEN
    RAISE EXCEPTION 'Organization RLS leaked or hid tenant A';
  END IF;
  IF (SELECT count(*) FROM "Campus") <> 1 THEN
    RAISE EXCEPTION 'Campus RLS leaked or hid tenant A';
  END IF;
  IF (SELECT count(*) FROM "Membership") <> 1 THEN
    RAISE EXCEPTION 'Membership RLS leaked or hid tenant A';
  END IF;
  IF (SELECT count(*) FROM "User") <> 1 THEN
    RAISE EXCEPTION 'User RLS did not expose the member identity to tenant A';
  END IF;
END $$;

SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000003', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM "Organization") <> 0
     OR (SELECT count(*) FROM "Campus") <> 0
     OR (SELECT count(*) FROM "Membership") <> 0
     OR (SELECT count(*) FROM "User") <> 0 THEN
    RAISE EXCEPTION 'Cross-tenant data is visible without a matching membership';
  END IF;
END $$;

ROLLBACK;
