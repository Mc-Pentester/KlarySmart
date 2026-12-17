-- Phase 12: real PostgreSQL transaction, RLS and tombstone visibility checks.
-- Runs after migrations and runtime least-privilege grants in CI.
BEGIN;

INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
 ('91000000-0000-4000-8000-000000000001','Sync Tombstone A','sync-tombstone-a',now()),
 ('91000000-0000-4000-8000-000000000002','Sync Tombstone B','sync-tombstone-b',now());

INSERT INTO public."User" ("id","email","displayName") VALUES
 ('92000000-0000-4000-8000-000000000001','sync-tombstone-a@example.invalid','Sync Tombstone A'),
 ('92000000-0000-4000-8000-000000000002','sync-tombstone-b@example.invalid','Sync Tombstone B');

INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
 ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','ACTIVE'),
 ('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000002','ACTIVE');

INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform") VALUES
 ('94000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001','sync-tombstone-device-a','WEB'),
 ('94000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000002','93000000-0000-4000-8000-000000000002','sync-tombstone-device-b','WEB');

INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName","syncVersion") VALUES
 ('95000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','KLS-LN222222','PrivateFirst','PrivateLast',2),
 ('95000001-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000002','KLS-LN2222A2','OtherFirst','OtherLast',1);

-- Prove the business row, operation journal and change journal participate in
-- one PostgreSQL transaction: rollback leaves all three unchanged.
SAVEPOINT before_atomic_sync_change;
UPDATE public."Student"
SET "deletedAt"=now(), "syncVersion"="syncVersion"+1, "updatedAt"=now()
WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid
  AND "id"='95000000-0000-4000-8000-000000000001'::uuid
  AND "syncVersion"=2 AND "deletedAt" IS NULL;
INSERT INTO public."SyncOperation"
 ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","completedAt")
VALUES
 ('96000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001',
  '94000000-0000-4000-8000-000000000001','tombstone-atomic-rollback','rollback-hash',
  'PUSH','COMPLETED',now());
INSERT INTO public."SyncChange"
 ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata")
VALUES
 ('97000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001',
  '96000000-0000-4000-8000-000000000001','student','95000000-0000-4000-8000-000000000001',3,
  jsonb_build_object('tombstone',jsonb_build_object(
    'id','95000000-0000-4000-8000-000000000001','version',3,'deletedAt',now()
  )));
ROLLBACK TO SAVEPOINT before_atomic_sync_change;

DO $atomicity$
BEGIN
  IF (SELECT "syncVersion" FROM public."Student"
      WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid
        AND "id"='95000000-0000-4000-8000-000000000001'::uuid) <> 2
     OR (SELECT "deletedAt" FROM public."Student"
         WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid
           AND "id"='95000000-0000-4000-8000-000000000001'::uuid) IS NOT NULL
     OR EXISTS (SELECT 1 FROM public."SyncOperation" WHERE "id"='96000000-0000-4000-8000-000000000001'::uuid)
     OR EXISTS (SELECT 1 FROM public."SyncChange" WHERE "id"='97000000-0000-4000-8000-000000000001'::uuid) THEN
    RAISE EXCEPTION 'Student deletion and sync journal did not roll back atomically';
  END IF;
END $atomicity$;

-- Commit the complete logical deletion and its minimal tombstone together.
UPDATE public."Student"
SET "deletedAt"=now(), "syncVersion"="syncVersion"+1, "updatedAt"=now()
WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid
  AND "id"='95000000-0000-4000-8000-000000000001'::uuid
  AND "syncVersion"=2 AND "deletedAt" IS NULL;
INSERT INTO public."SyncOperation"
 ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","completedAt")
VALUES
 ('96000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001',
  '94000000-0000-4000-8000-000000000001','tombstone-atomic-commit','commit-hash',
  'PUSH','COMPLETED',now());
INSERT INTO public."SyncChange"
 ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata")
VALUES
 ('97000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001',
  '96000000-0000-4000-8000-000000000002','student','95000000-0000-4000-8000-000000000001',3,
  jsonb_build_object('tombstone',jsonb_build_object(
    'id','95000000-0000-4000-8000-000000000001','version',3,'deletedAt',now()
  )));

-- Runtime reads must see the tombstone in tenant A, no active snapshot row,
-- and absolutely no tenant B changes or personal data in tombstone metadata.
SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','91000000-0000-4000-8000-000000000001',true);
DO $tenant_a$
DECLARE v_metadata jsonb; v_count integer; v_sequence bigint; v_highwater bigint;
BEGIN
  SELECT count(*) INTO v_count FROM public."Student"
  WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid AND "deletedAt" IS NULL;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Deleted student leaked into active snapshot'; END IF;

  SELECT count(*) INTO v_count FROM public."Student"
  WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid AND "deletedAt" IS NOT NULL;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Logical tombstone row missing'; END IF;

  SELECT "sequence" INTO v_sequence FROM public."SyncChange"
  WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid
    AND "id"='97000000-0000-4000-8000-000000000002'::uuid;
  v_highwater := public.lock_sync_journal_state('91000000-0000-4000-8000-000000000001'::uuid);
  IF v_sequence IS NULL OR v_sequence < 1 OR v_highwater < v_sequence THEN
    RAISE EXCEPTION 'Commit-ordered sync journal sequence is missing or regressed';
  END IF;

  SELECT "metadata" INTO v_metadata FROM public."SyncChange"
  WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid
    AND "entityId"='95000000-0000-4000-8000-000000000001';
  IF v_metadata IS NULL
     OR v_metadata->'tombstone'->>'id' <> '95000000-0000-4000-8000-000000000001'
     OR (v_metadata->'tombstone'->>'version')::integer <> 3
     OR v_metadata->'tombstone'->>'deletedAt' IS NULL
     OR v_metadata::text LIKE '%PrivateFirst%'
     OR v_metadata::text LIKE '%PrivateLast%'
     OR v_metadata::text LIKE '%KLS-LN222222%' THEN
    RAISE EXCEPTION 'Tombstone is missing required fields or contains PII';
  END IF;
  SELECT count(*) INTO v_count FROM public."SyncChange"
  WHERE "organizationId"='91000000-0000-4000-8000-000000000002'::uuid;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Tenant A can read tenant B sync changes'; END IF;
END $tenant_a$;

SELECT set_config('app.current_organization_id','91000000-0000-4000-8000-000000000002',true);
DO $tenant_b$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public."SyncChange"
  WHERE "organizationId"='91000000-0000-4000-8000-000000000001'::uuid;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Tenant B can read tenant A tombstone'; END IF;
END $tenant_b$;

ROLLBACK;
