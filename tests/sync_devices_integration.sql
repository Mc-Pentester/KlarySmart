-- Phase 11 device lifecycle: actual PostgreSQL schema, constraints and runtime RLS.
BEGIN;
INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
 ('81000000-0000-4000-8000-000000000001','Sync School A','sync-school-a',now()),
 ('81000000-0000-4000-8000-000000000002','Sync School B','sync-school-b',now());
INSERT INTO public."User" ("id","email","displayName") VALUES
 ('82000000-0000-4000-8000-000000000001','sync-a@example.ht','Sync A'),
 ('82000000-0000-4000-8000-000000000002','sync-b@example.ht','Sync B'),
 ('82000000-0000-4000-8000-000000000003','sync-a2@example.ht','Sync A2');
INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
 ('83000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','ACTIVE'),
 ('83000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000002','ACTIVE'),
 ('83000000-0000-4000-8000-000000000003','81000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000003','ACTIVE');
INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform","lastSeenAt","revokedAt") VALUES
 ('84000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001','85000000-0000-4000-8000-000000000001','WEB',now(),NULL),
 ('84000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000002','83000000-0000-4000-8000-000000000002','85000000-0000-4000-8000-000000000002','ANDROID',now(),NULL);
INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
VALUES ('86000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','sync.device.registered','Device','84000000-0000-4000-8000-000000000001','{"platform":"WEB"}');
DO $$
DECLARE v_id uuid; v_count integer;
BEGIN
  INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform","lastSeenAt","revokedAt")
  VALUES ('84000000-0000-4000-8000-000000000003','81000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001','85000000-0000-4000-8000-000000000001','WEB',now(),NULL)
  ON CONFLICT ("organizationId","deviceKey") DO UPDATE SET "lastSeenAt"=now()
  WHERE public."Device"."membershipId"=EXCLUDED."membershipId" AND public."Device"."platform"=EXCLUDED."platform" AND public."Device"."revokedAt" IS NULL
  RETURNING "id" INTO v_id;
  IF v_id <> '84000000-0000-4000-8000-000000000001'::uuid THEN RAISE EXCEPTION 'Idempotent registration changed identity'; END IF;
  INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform","lastSeenAt","revokedAt")
  VALUES ('84000000-0000-4000-8000-000000000004','81000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000003','85000000-0000-4000-8000-000000000001','ANDROID',now(),NULL)
  ON CONFLICT ("organizationId","deviceKey") DO UPDATE SET "lastSeenAt"=now()
  WHERE public."Device"."membershipId"=EXCLUDED."membershipId" AND public."Device"."platform"=EXCLUDED."platform" AND public."Device"."revokedAt" IS NULL;
  GET DIAGNOSTICS v_count=ROW_COUNT; IF v_count<>0 THEN RAISE EXCEPTION 'Cross-membership key reuse accepted'; END IF;
  UPDATE public."Device" SET "revokedAt"=now() WHERE "organizationId"='81000000-0000-4000-8000-000000000001'::uuid AND "id"='84000000-0000-4000-8000-000000000001'::uuid AND "revokedAt" IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Device revocation failed'; END IF;
  INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform","lastSeenAt","revokedAt")
  VALUES ('84000000-0000-4000-8000-000000000005','81000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001','85000000-0000-4000-8000-000000000001','WEB',now(),NULL)
  ON CONFLICT ("organizationId","deviceKey") DO UPDATE SET "lastSeenAt"=now()
  WHERE public."Device"."membershipId"=EXCLUDED."membershipId" AND public."Device"."platform"=EXCLUDED."platform" AND public."Device"."revokedAt" IS NULL;
  GET DIAGNOSTICS v_count=ROW_COUNT; IF v_count<>0 THEN RAISE EXCEPTION 'Revoked device reactivated'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public."AuditEvent" WHERE "organizationId"='81000000-0000-4000-8000-000000000001' AND "action"='sync.device.registered') THEN RAISE EXCEPTION 'Registration audit missing'; END IF;
END $$;
SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','81000000-0000-4000-8000-000000000001',true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public."Device")<>1 THEN RAISE EXCEPTION 'Runtime RLS exposed another school device'; END IF;
  IF NOT has_table_privilege(current_user,'public."Device"','UPDATE') OR NOT has_table_privilege(current_user,'public."Device"','INSERT') THEN RAISE EXCEPTION 'Device lifecycle grants missing'; END IF;
  IF NOT has_table_privilege(current_user,'public."AuditEvent"','INSERT') THEN RAISE EXCEPTION 'Audit insert grant missing'; END IF;
  BEGIN
    INSERT INTO public."Device" ("id","organizationId","membershipId","deviceKey","platform","lastSeenAt","revokedAt")
    VALUES ('87000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000002','83000000-0000-4000-8000-000000000002','88000000-0000-4000-8000-000000000001','WEB',now(),NULL);
    RAISE EXCEPTION 'Cross-tenant device insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
