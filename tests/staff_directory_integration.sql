-- Phase 9.1: exercise staff directory uniqueness, campus ownership and RLS
-- against the actual least-privilege runtime role on disposable PostgreSQL.
BEGIN;

SELECT set_config('app.current_organization_id', '91000000-0000-4000-8000-000000000001', true);
INSERT INTO public."Organization" ("id","name","slug","updatedAt")
VALUES ('91000000-0000-4000-8000-000000000001','Staff Test A','staff-test-a',now());
INSERT INTO public."Campus" ("id","organizationId","name","code")
VALUES ('92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','Campus A','STAFF-A');

SELECT set_config('app.current_organization_id', '91000000-0000-4000-8000-000000000002', true);
INSERT INTO public."Organization" ("id","name","slug","updatedAt")
VALUES ('91000000-0000-4000-8000-000000000002','Staff Test B','staff-test-b',now());
INSERT INTO public."Campus" ("id","organizationId","name","code")
VALUES ('92000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000002','Campus B','STAFF-B');

-- The same employee number is valid in different schools.
INSERT INTO public."StaffMember"
 ("id","organizationId","campusId","employeeNumber","firstName","lastName","position")
VALUES
 ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','EMP-001','Jean','Pierre','Enseignant'),
 ('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000002','EMP-001','Marie','Paul','Directrice');

DO $staff_constraints$
BEGIN
  BEGIN
    INSERT INTO public."StaffMember"
      ("id","organizationId","employeeNumber","firstName","lastName","position")
    VALUES ('93000000-0000-4000-8000-000000000003','91000000-0000-4000-8000-000000000001','EMP-001','Duplicate','Matricule','Enseignant');
    RAISE EXCEPTION 'Duplicate employee number unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public."StaffMember"
      ("id","organizationId","campusId","employeeNumber","firstName","lastName","position")
    VALUES ('93000000-0000-4000-8000-000000000004','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000002','EMP-002','Cross','Campus','Enseignant');
    RAISE EXCEPTION 'Cross-tenant campus assignment unexpectedly succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $staff_constraints$;

SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id', '91000000-0000-4000-8000-000000000001', true);

DO $staff_rls$
BEGIN
  IF (SELECT count(*) FROM public."StaffMember") <> 1 THEN
    RAISE EXCEPTION 'StaffMember RLS leaked or hid the current tenant staff';
  END IF;
  IF EXISTS (SELECT 1 FROM public."StaffMember" WHERE "organizationId" <> '91000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'StaffMember RLS exposed another tenant';
  END IF;
  IF has_table_privilege(current_user, 'public."StaffMember"', 'DELETE') THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has DELETE on StaffMember';
  END IF;
  IF NOT has_table_privilege(current_user, 'public."StaffMember"', 'SELECT')
     OR NOT has_table_privilege(current_user, 'public."StaffMember"', 'INSERT')
     OR NOT has_table_privilege(current_user, 'public."StaffMember"', 'UPDATE') THEN
    RAISE EXCEPTION 'Runtime role is missing a required staff directory privilege';
  END IF;
END $staff_rls$;

-- A runtime insert with another tenant ID is rejected by WITH CHECK.
DO $staff_write_guard$
BEGIN
  BEGIN
    INSERT INTO public."StaffMember"
      ("id","organizationId","employeeNumber","firstName","lastName","position")
    VALUES ('93000000-0000-4000-8000-000000000005','91000000-0000-4000-8000-000000000002','EMP-003','Intruder','Tenant','Enseignant');
    RAISE EXCEPTION 'Runtime role unexpectedly inserted another tenant staff record';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $staff_write_guard$;

ROLLBACK;
