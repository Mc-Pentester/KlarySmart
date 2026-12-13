-- Executed by CI against a disposable PostgreSQL database after migrations.
-- Exercise the actual least-privilege application role, not a test role with broad grants.
BEGIN;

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
VALUES ('30000000-0000-4000-8000-000000000001', 'shared@example.invalid', 'Shared user'),
       ('30000000-0000-4000-8000-000000000002', 'second@example.invalid', 'Second user'),
       ('30000000-0000-4000-8000-000000000003', 'tenant-b-only@example.invalid', 'Tenant B only');

INSERT INTO "Membership" ("id", "organizationId", "userId")
VALUES ('40000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000001'),
       ('40000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000002',
        '30000000-0000-4000-8000-000000000001'),
       ('40000000-0000-4000-8000-000000000003',
        '10000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000002'),
       ('40000000-0000-4000-8000-000000000004',
        '10000000-0000-4000-8000-000000000002',
        '30000000-0000-4000-8000-000000000003');

INSERT INTO "Device" ("id", "organizationId", "membershipId", "deviceKey", "platform")
VALUES ('80000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',
        '40000000-0000-4000-8000-000000000001', 'device-a', 'ANDROID'),
       ('80000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000002',
        '40000000-0000-4000-8000-000000000002', 'device-b', 'ANDROID');
INSERT INTO "Device" ("id", "organizationId", "membershipId", "deviceKey", "platform")
VALUES ('80000000-0000-4000-8000-000000000003',
        '10000000-0000-4000-8000-000000000001',
        '40000000-0000-4000-8000-000000000003', 'device-a-second', 'WEB');
INSERT INTO "SyncInboxOperation"
  ("id", "organizationId", "deviceId", "idempotencyKey", "aggregateType", "aggregateId",
   "sequence", "baseVersion", "payloadHash", "payload")
VALUES
  ('83000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001',
   '80000000-0000-4000-8000-000000000001',
   '83000000-0000-4000-8000-000000000101',
   'student', '84000000-0000-4000-8000-000000000001', 1, 0,
   repeat('a', 64), '{"firstName":"A"}'::jsonb),
  ('83000000-0000-4000-8000-000000000002',
   '10000000-0000-4000-8000-000000000001',
   '80000000-0000-4000-8000-000000000003',
   '83000000-0000-4000-8000-000000000101',
   'student', '84000000-0000-4000-8000-000000000002', 1, 0,
   repeat('b', 64), '{"firstName":"Second device"}'::jsonb),
  ('83000000-0000-4000-8000-000000000003',
   '10000000-0000-4000-8000-000000000002',
   '80000000-0000-4000-8000-000000000002',
   '83000000-0000-4000-8000-000000000101',
   'student', '84000000-0000-4000-8000-000000000003', 1, 0,
   repeat('c', 64), '{"firstName":"B"}'::jsonb);
INSERT INTO "SyncOperation"
  ("id", "organizationId", "deviceId", "idempotencyKey", "payloadHash", "operationType")
VALUES ('81000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',
        '80000000-0000-4000-8000-000000000001', 'sync-a', 'hash-a', 'PUSH'),
       ('81000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000002',
        '80000000-0000-4000-8000-000000000002', 'sync-b', 'hash-b', 'PUSH');
INSERT INTO "SyncChange"
  ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata")
VALUES ('82000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001',
        '81000000-0000-4000-8000-000000000001', 'Student', 'student-a', 1, '{}'::jsonb),
       ('82000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000002',
        '81000000-0000-4000-8000-000000000002', 'Student', 'student-b', 1, '{}'::jsonb);

INSERT INTO "Role" ("id", "organizationId", "key", "name")
VALUES ('50000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000001', 'school-a-admin', 'School A Admin'),
       ('50000000-0000-4000-8000-000000000002',
        '10000000-0000-4000-8000-000000000002', 'school-b-admin', 'School B Admin'),
       ('50000000-0000-4000-8000-000000000005',
        NULL, 'school-admin', 'Global School Admin');

-- Global roles use organizationId NULL. A normal composite UNIQUE index allows
-- duplicate keys in that case, so assert the partial unique index closes the gap.
DO $global_role_key$
BEGIN
  BEGIN
    INSERT INTO "Role" ("id", "organizationId", "key", "name")
    VALUES ('50000000-0000-4000-8000-000000000006',
            NULL, 'school-admin', 'Duplicate Global School Admin');
    RAISE EXCEPTION 'Duplicate global role key unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $global_role_key$;

INSERT INTO "RolePermission" ("roleId", "permissionId")
VALUES ('50000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000006'),
       ('50000000-0000-4000-8000-000000000002', '61000000-0000-4000-8000-000000000006');
INSERT INTO "MembershipRole" ("organizationId", "membershipId", "roleId")
VALUES ('10000000-0000-4000-8000-000000000001',
        '40000000-0000-4000-8000-000000000001',
        '50000000-0000-4000-8000-000000000001'),
       ('10000000-0000-4000-8000-000000000002',
        '40000000-0000-4000-8000-000000000002',
        '50000000-0000-4000-8000-000000000002');

-- Seed one employee per tenant so staff-attendance RLS can be exercised below.
INSERT INTO "StaffMember" ("id","organizationId","campusId","employeeNumber","firstName","lastName","position")
VALUES ('71000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','EMP-A','Alice','TenantA','Teacher'),
       ('71000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','EMP-B','Bob','TenantB','Teacher');

SET LOCAL ROLE klarysmart_runtime;
DO $runtime$
BEGIN
  IF has_table_privilege(current_user, 'public."PlatformOperator"', 'SELECT')
     OR has_table_privilege(current_user, 'public."PlatformOperator"', 'INSERT')
     OR has_table_privilege(current_user, 'public."User"', 'INSERT')
     OR has_table_privilege(current_user, 'public."User"', 'UPDATE')
     OR has_table_privilege(current_user, 'public."User"', 'DELETE')
     OR has_table_privilege(current_user, 'public."Permission"', 'INSERT')
     OR has_table_privilege(current_user, 'public."Organization"', 'DELETE')
     OR has_table_privilege(current_user, 'public."AuditEvent"', 'UPDATE')
     OR has_table_privilege(current_user, 'public."AuditEvent"', 'DELETE')
     OR has_table_privilege(current_user, 'public."SyncInboxOperation"', 'DELETE')
     OR NOT has_table_privilege(current_user, 'public."SyncInboxOperation"', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public."SyncInboxOperation"', 'INSERT')
     OR NOT has_table_privilege(current_user, 'public."SyncInboxOperation"', 'UPDATE') THEN
    RAISE EXCEPTION 'Runtime role has an excessive table privilege';
  END IF;
END $runtime$;
SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000001', true);
DO $tenant_validation$
BEGIN
  IF (SELECT count(*) FROM "Organization") <> 1 THEN
    RAISE EXCEPTION 'Organization RLS leaked or hid tenant A';
  END IF;
  IF (SELECT count(*) FROM "Campus") <> 1 THEN
    RAISE EXCEPTION 'Campus RLS leaked or hid tenant A';
  END IF;
  IF (SELECT count(*) FROM "Membership") <> 2 THEN
    RAISE EXCEPTION 'Membership RLS leaked or hid tenant A';
  END IF;
  IF (SELECT count(*) FROM "User") <> 2 THEN
    RAISE EXCEPTION 'User RLS did not expose the member identity to tenant A';
  END IF;
  IF (SELECT count(*) FROM "Role") <> 2
     OR EXISTS (
       SELECT 1 FROM "Role" WHERE "key" = 'school-b-admin'
     )
     OR (SELECT count(*) FROM "Role" WHERE "organizationId" IS NULL) <> 1 THEN
    RAISE EXCEPTION 'Tenant A role visibility leaked another tenant role or hid the global catalog';
  END IF;
  IF (SELECT count(*) FROM "RolePermission") <> 1 THEN
    RAISE EXCEPTION 'Tenant A can see another tenant role-permission link';
  END IF;
  IF (SELECT count(*) FROM "MembershipRole") <> 1 THEN
    RAISE EXCEPTION 'Tenant A can see another tenant membership-role link';
  END IF;
  -- The global catalogue may grow as modules add permissions. Keep a
  -- minimum baseline instead of freezing its total row count.
  IF (SELECT count(*) FROM "Permission") < 80
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'campus.read')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'student.read')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'grade.publish')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'announcement.read')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'announcement.create')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'announcement.publish')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'notification.read')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'notification.update')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'message.read')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'message.reply')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'staff.contract.read')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'staff.contract.create')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'staff.contract.update')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'staff.attendance.read')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'staff.attendance.create')
     OR NOT EXISTS (SELECT 1 FROM "Permission" WHERE "key" = 'staff.attendance.update') THEN
    RAISE EXCEPTION 'Global permission catalog should be complete and readable';
  END IF;
  IF (SELECT count(*) FROM "SyncChange") <> 1 THEN
    RAISE EXCEPTION 'SyncChange RLS leaked or hid tenant A';
  END IF;
  IF (SELECT count(*) FROM "SyncInboxOperation") <> 2 THEN
    RAISE EXCEPTION 'SyncInboxOperation RLS leaked or hid tenant A';
  END IF;
END $tenant_validation$;

-- Audit events accept a same-tenant actor or a system NULL actor, but never
-- an identity that belongs only to another tenant. Membership existence is
-- intentional: historical events remain attributable after membership status changes.
INSERT INTO "AuditEvent"
  ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
VALUES
  ('90000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000001',
   'student.viewed', 'Student', 'student-a', '{}'::jsonb),
  ('90000000-0000-4000-8000-000000000002',
   '10000000-0000-4000-8000-000000000001',
   NULL, 'system.export.completed', 'Export', 'export-a', '{}'::jsonb);
DO $audit_actor_scope$
BEGIN
  BEGIN
    INSERT INTO "AuditEvent"
      ("id", "organizationId", "actorUserId", "action", "entityType", "metadata")
    VALUES ('90000000-0000-4000-8000-000000000003',
            '10000000-0000-4000-8000-000000000001',
            '30000000-0000-4000-8000-000000000003',
            'student.viewed', 'Student', '{}'::jsonb);
    RAISE EXCEPTION 'Tenant A unexpectedly attributed an audit event to a tenant B-only user';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END $audit_actor_scope$;

-- Staff attendance is isolated by organization and cannot write across tenants.
INSERT INTO "StaffAttendanceRecord" ("id","organizationId","staffMemberId","attendanceDate","status","recordedByUserId")
VALUES ('72000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001',DATE '2026-12-10','PRESENT','30000000-0000-4000-8000-000000000001');
DO $staff_attendance_tenant$
BEGIN
 IF (SELECT count(*) FROM "StaffAttendanceRecord") <> 1 THEN
  RAISE EXCEPTION 'Staff attendance RLS leaked or hid tenant A';
 END IF;
 BEGIN
  INSERT INTO "StaffAttendanceRecord" ("id","organizationId","staffMemberId","attendanceDate","status","recordedByUserId")
  VALUES ('72000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','71000000-0000-4000-8000-000000000002',DATE '2026-12-10','PRESENT','30000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'Tenant A unexpectedly inserted staff attendance for tenant B';
 EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN
  NULL;
 END;
END $staff_attendance_tenant$;



-- Notification rows can be inserted for verified tenant recipients, but each
-- session can read and update only the notification rows addressed to its user.
SELECT set_config('app.current_user_id', '30000000-0000-4000-8000-000000000001', true);
INSERT INTO "Notification"
  ("id","organizationId","userId","category","title","body")
VALUES
  ('62000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000001','SYSTEM','For user one','Private one'),
  ('62000000-0000-4000-8000-000000000002',
   '10000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000002','SYSTEM','For user two','Private two');
DO $notification_owner$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM "Notification") <> 1 THEN
    RAISE EXCEPTION 'Notification RLS exposed another recipient notification';
  END IF;
  UPDATE "Notification" SET "readAt" = now()
  WHERE "id" = '62000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN
    RAISE EXCEPTION 'A user modified another recipient notification';
  END IF;
  UPDATE "Notification" SET "readAt" = now()
  WHERE "id" = '62000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'A user could not mark their own notification as read';
  END IF;
END $notification_owner$;

-- SyncChange is tenant-scoped even though it is linked to SyncOperation.
DO $$
BEGIN
  BEGIN
    INSERT INTO "SyncChange"
      ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata")
    VALUES ('82000000-0000-4000-8000-000000000099',
            '10000000-0000-4000-8000-000000000002',
            '81000000-0000-4000-8000-000000000002', 'Student', 'foreign-student', 2, '{}'::jsonb);
    RAISE EXCEPTION 'Tenant A unexpectedly inserted a SyncChange for tenant B';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

-- Sync inbox rows remain tenant-isolated and idempotency keys are scoped per device.
DO $sync_inbox_tenant$
BEGIN
  BEGIN
    INSERT INTO "SyncInboxOperation"
      ("id", "organizationId", "deviceId", "idempotencyKey", "aggregateType", "aggregateId",
       "sequence", "baseVersion", "payloadHash", "payload")
    VALUES ('83000000-0000-4000-8000-000000000099',
            '10000000-0000-4000-8000-000000000002',
            '80000000-0000-4000-8000-000000000002',
            '83000000-0000-4000-8000-000000000199',
            'student', '84000000-0000-4000-8000-000000000099', 1, 0,
            repeat('d', 64), '{}'::jsonb);
    RAISE EXCEPTION 'Tenant A unexpectedly inserted a sync inbox row for tenant B';
  EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN
    NULL;
  END;
END $sync_inbox_tenant$;

-- A tenant runtime role must not create global identities, even if it has the
-- table-level INSERT privilege. The RLS policy is the final boundary.
DO $$
BEGIN
  BEGIN
    INSERT INTO "User" ("id", "email", "displayName")
    VALUES ('30000000-0000-4000-8000-000000000099', 'intruder@example.invalid', 'Intruder');
    RAISE EXCEPTION 'Tenant runtime unexpectedly inserted a global identity';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

-- Tenant A cannot attach its own role to a membership from tenant B.
DO $$
BEGIN
  BEGIN
    INSERT INTO "MembershipRole" ("organizationId", "membershipId", "roleId")
    VALUES ('10000000-0000-4000-8000-000000000001',
            '40000000-0000-4000-8000-000000000002',
            '50000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Cross-tenant membership-role assignment unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

-- A tenant cannot assign a role owned by another tenant to its own membership.
-- The role-scope trigger sees only roles visible under RLS; the composite FK
-- then enforces the tenant/global scope at the database boundary.
DO $tenant_role_scope$
BEGIN
  BEGIN
    INSERT INTO "MembershipRole" ("organizationId", "membershipId", "roleId")
    VALUES ('10000000-0000-4000-8000-000000000001',
            '40000000-0000-4000-8000-000000000001',
            '50000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'Tenant A unexpectedly assigned tenant B role to its membership';
  EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN
    NULL;
  END;
END $tenant_role_scope$;

-- A tenant runtime cannot grant itself platform-operator status.
DO $$
BEGIN
  BEGIN
    INSERT INTO "PlatformOperator" ("id", "userId")
    VALUES ('70000000-0000-4000-8000-000000000001',
            '30000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Tenant runtime unexpectedly modified PlatformOperator';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

-- Tenant A may create a custom role, but may not create a global role.
DO $$
DECLARE affected integer;
BEGIN
  INSERT INTO "Role" ("id", "organizationId", "key", "name")
  VALUES ('50000000-0000-4000-8000-000000000003',
          '10000000-0000-4000-8000-000000000001', 'school-a-custom', 'School A Custom');
  BEGIN
    INSERT INTO "Role" ("id", "organizationId", "key", "name")
    VALUES ('50000000-0000-4000-8000-000000000004', NULL, 'rogue-global', 'Rogue Global');
    RAISE EXCEPTION 'Tenant runtime unexpectedly created a global role';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  UPDATE "Role" SET "name" = 'Tampered' WHERE "id" = '50000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN
    RAISE EXCEPTION 'Tenant A modified another tenant role';
  END IF;
END $$;

-- The permission catalogue is readable but immutable to tenant sessions.
DO $$
DECLARE affected integer;
BEGIN
  BEGIN
    INSERT INTO "Permission" ("id", "key", "description")
    VALUES ('60000000-0000-4000-8000-000000000002', 'rogue.permission', 'Rogue');
    RAISE EXCEPTION 'Tenant runtime unexpectedly inserted a permission';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    UPDATE "Permission" SET "description" = 'Tampered'
    WHERE "id" = '61000000-0000-4000-8000-000000000006';
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 0 THEN
      RAISE EXCEPTION 'Tenant runtime modified the permission catalogue';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    DELETE FROM "Permission" WHERE "id" = '61000000-0000-4000-8000-000000000006';
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 0 THEN
      RAISE EXCEPTION 'Tenant runtime deleted from the permission catalogue';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;

-- Tenant A cannot link its role to a permission through another tenant's role,
-- nor reassign its membership to a role owned by tenant B.
DO $tenant_role_reassign$
BEGIN
  BEGIN
    INSERT INTO "RolePermission" ("roleId", "permissionId")
    VALUES ('50000000-0000-4000-8000-000000000002',
            '61000000-0000-4000-8000-000000000006');
    RAISE EXCEPTION 'Tenant A unexpectedly changed tenant B role permissions';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    UPDATE "MembershipRole"
    SET "roleId" = '50000000-0000-4000-8000-000000000002'
    WHERE "organizationId" = '10000000-0000-4000-8000-000000000001'
      AND "membershipId" = '40000000-0000-4000-8000-000000000001'
      AND "roleId" = '50000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Tenant A unexpectedly assigned a tenant B role';
  EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN
    NULL;
  END;
END $tenant_role_reassign$;

SELECT set_config('app.current_organization_id', '10000000-0000-4000-8000-000000000003', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM "Organization") <> 0
     OR (SELECT count(*) FROM "Campus") <> 0
     OR (SELECT count(*) FROM "Membership") <> 0
     OR (SELECT count(*) FROM "User") <> 0
     OR (SELECT count(*) FROM "Role") <> 1
     OR (SELECT count(*) FROM "Role" WHERE "organizationId" IS NULL) <> 1
     OR (SELECT count(*) FROM "MembershipRole") <> 0 THEN
    RAISE EXCEPTION 'Cross-tenant data is visible without a matching membership';
  END IF;
END $$;

ROLLBACK;
