-- Campus replication integration: actual PostgreSQL, runtime grants and tenant RLS.
-- Runs after migrations and least-privilege grants against disposable CI PostgreSQL.
BEGIN;

INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
 ('a1000000-0000-4000-8000-000000000001','Campus Sync A','campus-sync-a',now()),
 ('a1000000-0000-4000-8000-000000000002','Campus Sync B','campus-sync-b',now());

INSERT INTO public."User" ("id","email","displayName") VALUES
 ('a2000000-0000-4000-8000-000000000001','campus-sync-a@example.invalid','Campus Sync A'),
 ('a2000000-0000-4000-8000-000000000002','campus-sync-b@example.invalid','Campus Sync B');

INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
 ('a3000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','ACTIVE'),
 ('a3000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000002','ACTIVE');

INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform") VALUES
 ('a4000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','campus-sync-device-a','WEB'),
 ('a4000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','a3000000-0000-4000-8000-000000000002','campus-sync-device-b','WEB');

INSERT INTO public."Role" ("id","organizationId","key","name") VALUES
 ('a5000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','direction','Campus Sync Direction');

INSERT INTO public."RolePermission" ("roleId","permissionId")
SELECT 'a5000000-0000-4000-8000-000000000001'::uuid, p."id"
FROM public."Permission" p
WHERE p."key" IN ('campus.read','campus.delete');

INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId")
VALUES ('a1000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000001');

INSERT INTO public."Campus" ("id","organizationId","name","code") VALUES
 ('a6000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','Campus Initial','INITIAL'),
 ('a6000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000002','Campus Secret','SECRET');

INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName","syncVersion") VALUES
 ('a7000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','KLS-CAMPUS01','Student','Preserve',1);

INSERT INTO public."SyncOperation"
 ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","completedAt")
VALUES
 ('a8000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','a4000000-0000-4000-8000-000000000002','campus-sync-b-seed','b-hash','PUSH','COMPLETED',now());

INSERT INTO public."SyncChange"
 ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata")
VALUES
 ('a9000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','a8000000-0000-4000-8000-000000000001','campus','a6000000-0000-4000-8000-000000000002',1,
  jsonb_build_object('campus',jsonb_build_object('id','a6000000-0000-4000-8000-000000000002','name','Campus Secret','code','SECRET','syncVersion',1)));

-- The client-visible outbox and student row are sentinels: campus operations
-- must not mutate either one.
INSERT INTO public."SyncInboxOperation"
 ("id","organizationId","deviceId","idempotencyKey","aggregateType","aggregateId","sequence","baseVersion","operationKind","payloadHash","payload")
VALUES
 ('aa000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','campus-sync-student-outbox-preservation-0001','student','a7000000-0000-4000-8000-000000000001',1,0,'CREATE',repeat('c',64),'{"firstName":"Student","lastName":"Preserve"}'::jsonb);

SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','a1000000-0000-4000-8000-000000000001',true);

DO $initial_snapshot$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public."Campus"
   WHERE "deletedAt" IS NULL;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Campus snapshot did not isolate tenant A active campuses'; END IF;
  IF EXISTS (SELECT 1 FROM public."Campus" WHERE "id"='a6000000-0000-4000-8000-000000000002'::uuid) THEN
    RAISE EXCEPTION 'Tenant A can read tenant B campus';
  END IF;
  IF (SELECT count(*) FROM public."RolePermission" rp
      JOIN public."Permission" p ON p."id"=rp."permissionId"
      JOIN public."MembershipRole" mr ON mr."roleId"=rp."roleId"
      WHERE mr."organizationId"='a1000000-0000-4000-8000-000000000001'::uuid
        AND mr."membershipId"='a3000000-0000-4000-8000-000000000001'::uuid
        AND p."key" IN ('campus.read','campus.delete')) <> 2 THEN
    RAISE EXCEPTION 'Campus read/delete permissions are not visible to the assigned Direction membership';
  END IF;
END $initial_snapshot$;

-- Rename and its journal event are written under the actual runtime role.
DO $rename$
DECLARE v_campus public."Campus"%ROWTYPE; v_operation uuid := 'ab000000-0000-4000-8000-000000000001';
BEGIN
  UPDATE public."Campus"
     SET "name"='Campus Nord', "syncVersion"="syncVersion"+1, "updatedAt"=now()
   WHERE "organizationId"='a1000000-0000-4000-8000-000000000001'::uuid
     AND "id"='a6000000-0000-4000-8000-000000000001'::uuid
     AND "deletedAt" IS NULL
   RETURNING * INTO v_campus;
  IF v_campus."id" IS NULL OR v_campus."syncVersion" <> 2 THEN
    RAISE EXCEPTION 'Campus rename did not advance the version';
  END IF;
  INSERT INTO public."SyncOperation"
   ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","completedAt")
  VALUES (v_operation,'a1000000-0000-4000-8000-000000000001',NULL,'campus-sync-rename','rename-hash','PUSH','COMPLETED',now());
  INSERT INTO public."SyncChange"
   ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata")
  VALUES ('ac000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001',v_operation,'campus',v_campus."id",v_campus."syncVersion",
    jsonb_build_object('campus',jsonb_build_object('id',v_campus."id",'name',v_campus."name",'code',v_campus."code",'syncVersion',v_campus."syncVersion")));
END $rename$;

DO $rename_visible$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."Campus" WHERE "id"='a6000000-0000-4000-8000-000000000001'::uuid AND "name"='Campus Nord' AND "syncVersion"=2) THEN
    RAISE EXCEPTION 'Renamed campus is not visible in tenant snapshot';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public."SyncChange" WHERE "entityType"='campus' AND "entityId"='a6000000-0000-4000-8000-000000000001'::uuid AND "changeVersion"=2 AND "metadata"->'campus'->>'name'='Campus Nord') THEN
    RAISE EXCEPTION 'Campus rename event is missing from Pull journal';
  END IF;
END $rename_visible$;

-- Soft delete, tombstone and audit event must all commit in the same tenant
-- transaction. The row is removed from active snapshots, not physically deleted.
DO $delete$
DECLARE v_campus public."Campus"%ROWTYPE; v_operation uuid := 'ab000000-0000-4000-8000-000000000002'; v_deleted_at timestamptz := now();
BEGIN
  UPDATE public."Campus"
     SET "deletedAt"=v_deleted_at, "syncVersion"="syncVersion"+1, "updatedAt"=v_deleted_at
   WHERE "organizationId"='a1000000-0000-4000-8000-000000000001'::uuid
     AND "id"='a6000000-0000-4000-8000-000000000001'::uuid
     AND "deletedAt" IS NULL
   RETURNING * INTO v_campus;
  IF v_campus."id" IS NULL OR v_campus."syncVersion" <> 3 THEN
    RAISE EXCEPTION 'Campus soft delete did not advance the version';
  END IF;
  INSERT INTO public."SyncOperation"
   ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","completedAt")
  VALUES (v_operation,'a1000000-0000-4000-8000-000000000001',NULL,'campus-sync-delete','delete-hash','PUSH','COMPLETED',now());
  INSERT INTO public."SyncChange"
   ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata")
  VALUES ('ac000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001',v_operation,'campus',v_campus."id",v_campus."syncVersion",
    jsonb_build_object('tombstone',jsonb_build_object('id',v_campus."id",'version',v_campus."syncVersion",'deletedAt',v_deleted_at)));
  INSERT INTO public."AuditEvent"
   ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
  VALUES ('ad000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','campus.deleted','Campus',v_campus."id",jsonb_build_object('syncVersion',v_campus."syncVersion"));
END $delete$;

DO $final_assertions$
DECLARE v_count integer; v_tombstone jsonb;
BEGIN
  SELECT count(*) INTO v_count FROM public."Campus" WHERE "deletedAt" IS NULL;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Soft-deleted campus remains in active snapshot'; END IF;
  SELECT "metadata" INTO v_tombstone FROM public."SyncChange"
   WHERE "entityType"='campus' AND "entityId"='a6000000-0000-4000-8000-000000000001'::uuid
   ORDER BY "changeVersion" DESC LIMIT 1;
  IF v_tombstone->'tombstone'->>'id' <> 'a6000000-0000-4000-8000-000000000001'
     OR (v_tombstone->'tombstone'->>'version')::integer <> 3
     OR v_tombstone->'tombstone'->>'deletedAt' IS NULL THEN
    RAISE EXCEPTION 'Campus Pull tombstone is missing or malformed';
  END IF;
  IF (SELECT count(*) FROM public."AuditEvent" WHERE "action"='campus.deleted' AND "entityId"='a6000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'Campus deletion audit event is missing';
  END IF;
  IF (SELECT count(*) FROM public."Student" WHERE "id"='a7000000-0000-4000-8000-000000000001'::uuid AND "deletedAt" IS NULL AND "syncVersion"=1) <> 1 THEN
    RAISE EXCEPTION 'Campus sync changed or removed the student record';
  END IF;
  IF (SELECT count(*) FROM public."SyncInboxOperation" WHERE "id"='aa000000-0000-4000-8000-000000000001'::uuid) <> 1 THEN
    RAISE EXCEPTION 'Campus sync changed or removed the pending student outbox operation';
  END IF;
  IF EXISTS (SELECT 1 FROM public."SyncChange" WHERE "organizationId"='a1000000-0000-4000-8000-000000000002'::uuid) THEN
    RAISE EXCEPTION 'Tenant A can read tenant B Pull journal';
  END IF;
END $final_assertions$;

ROLLBACK;
