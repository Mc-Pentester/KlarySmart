-- Phase 9.2 contract integrity, tenant isolation and append-only history.
BEGIN;
SELECT set_config('app.current_organization_id','91000000-0000-4000-8000-000000000001',true);
INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES ('91000000-0000-4000-8000-000000000001','Contract School A','contract-a',now());
INSERT INTO public."Campus" ("id","organizationId","name","code") VALUES ('92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','A','CA');
INSERT INTO public."StaffMember" ("id","organizationId","campusId","employeeNumber","firstName","lastName","position") VALUES ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','EMP-C1','Test','Person','Teacher');
INSERT INTO public."StaffContract" ("id","organizationId","staffMemberId","contractNumber","contractType","startDate","endDate","createdByUserId")
VALUES ('94000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001','CTR-001','FIXED_TERM','2026-09-01','2027-06-30','95000000-0000-4000-8000-000000000001');
INSERT INTO public."StaffContractHistory" ("organizationId","contractId","eventType","snapshot","actorUserId")
VALUES ('91000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000001','CREATED','{"contractNumber":"CTR-001"}','95000000-0000-4000-8000-000000000001');
DO $$
BEGIN
  BEGIN
    INSERT INTO public."StaffContract" ("organizationId","staffMemberId","contractNumber","contractType","startDate","endDate","createdByUserId")
    VALUES ('91000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001','CTR-002','FIXED_TERM','2027-01-01','2026-01-01','95000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Invalid contract dates unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public."StaffContract" ("organizationId","staffMemberId","contractNumber","contractType","startDate","createdByUserId")
    VALUES ('91000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001','CTR-001','PERMANENT','2027-01-01','95000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Duplicate contract number unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','91000000-0000-4000-8000-000000000001',true);
DO $$
BEGIN
 IF (SELECT count(*) FROM public."StaffContract")<>1 THEN RAISE EXCEPTION 'Contract RLS failed'; END IF;
 IF (SELECT count(*) FROM public."StaffContractHistory")<>1 THEN RAISE EXCEPTION 'Contract history RLS failed'; END IF;
 IF has_table_privilege(current_user,'public."StaffContractHistory"','UPDATE') OR has_table_privilege(current_user,'public."StaffContractHistory"','DELETE') THEN RAISE EXCEPTION 'History must be append-only'; END IF;
 IF NOT has_table_privilege(current_user,'public."StaffContract"','SELECT') OR NOT has_table_privilege(current_user,'public."StaffContract"','INSERT') OR NOT has_table_privilege(current_user,'public."StaffContract"','UPDATE') THEN RAISE EXCEPTION 'Missing contract runtime grants'; END IF;
END $$;
ROLLBACK;
