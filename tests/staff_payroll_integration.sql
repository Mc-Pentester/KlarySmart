-- Phase 9.5: tenant isolation, payroll separation of duties and append-only history.
BEGIN;
SELECT set_config('app.current_organization_id','10000000-0000-4000-8000-000000000001',true);
INSERT INTO "Organization"("id","name","slug","updatedAt") VALUES('10000000-0000-4000-8000-000000000001','Payroll A','payroll-a',now());
SELECT set_config('app.current_organization_id','10000000-0000-4000-8000-000000000002',true);
INSERT INTO "Organization"("id","name","slug","updatedAt") VALUES('10000000-0000-4000-8000-000000000002','Payroll B','payroll-b',now());
INSERT INTO "StaffMember"("id","organizationId","employeeNumber","firstName","lastName","position") VALUES('70000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','EMP-B','Ben','Two','Teacher');
SELECT set_config('app.current_organization_id','10000000-0000-4000-8000-000000000001',true);
INSERT INTO "StaffMember"("id","organizationId","employeeNumber","firstName","lastName","position") VALUES('70000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','EMP-A','Ada','One','Teacher');
INSERT INTO "StaffPayProfile"("id","organizationId","staffMemberId","baseSalary","currency","effectiveFrom","createdByUserId") VALUES('71000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001',1000,'HTG','2026-01-01','30000000-0000-4000-8000-000000000001');
INSERT INTO "PayrollRuleSet"("id","organizationId","name","currency","effectiveFrom","employeeDeductions","employerContributions","createdByUserId") VALUES('72000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Rules A','HTG','2026-01-01','[{"code":"TAX","label":"Configured","kind":"PERCENT","value":"10"}]'::jsonb,'[]'::jsonb,'30000000-0000-4000-8000-000000000001');
INSERT INTO "PayrollRun"("id","organizationId","ruleSetId","periodStart","periodEnd","currency","status","totalGross","totalDeductions","totalNet","totalEmployerCost","createdByUserId") VALUES('73000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001','2026-01-01','2026-01-31','HTG','DRAFT',1000,100,900,1000,'30000000-0000-4000-8000-000000000001');
INSERT INTO "PayrollLine"("id","organizationId","payrollRunId","staffMemberId","employeeNumber","employeeName","baseSalary","grossAmount","employeeDeductions","netAmount","employerContributions","employerCost") VALUES('74000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','EMP-A','Ada One',1000,1000,'[]'::jsonb,900,'[]'::jsonb,1000);
INSERT INTO "PayrollHistory"("id","organizationId","payrollRunId","eventType","snapshot","actorUserId") VALUES('75000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','GENERATED','{}'::jsonb,'30000000-0000-4000-8000-000000000001');
SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','10000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM "StaffPayProfile")<>1 OR (SELECT count(*) FROM "PayrollRuleSet")<>1 OR (SELECT count(*) FROM "PayrollRun")<>1 OR (SELECT count(*) FROM "PayrollLine")<>1 OR (SELECT count(*) FROM "PayrollHistory")<>1 THEN RAISE EXCEPTION 'Payroll tenant A cannot see its own records or sees another tenant'; END IF;
 IF has_table_privilege(current_user,'public."PayrollHistory"','UPDATE') OR has_table_privilege(current_user,'public."PayrollHistory"','DELETE') THEN RAISE EXCEPTION 'Payroll history must be append-only'; END IF;
END $$;
DO $$ BEGIN
 BEGIN
  INSERT INTO "PayrollRun"("id","organizationId","ruleSetId","periodStart","periodEnd","currency","status","totalGross","totalDeductions","totalNet","totalEmployerCost","createdByUserId") VALUES('73000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','72000000-0000-4000-8000-000000000001','2026-02-01','2026-02-28','HTG','DRAFT',1000,100,900,1000,'30000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'Cross-tenant payroll insert unexpectedly succeeded';
 EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN NULL; END;
END $$;
DO $$ DECLARE rejected boolean:=false; BEGIN
 BEGIN
  UPDATE "PayrollRun" SET "status"='APPROVED',"approvedAt"=now(),"approvedByUserId"="createdByUserId" WHERE "id"='73000000-0000-4000-8000-000000000001';
 EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Payroll creator unexpectedly approved their own run'; END IF;
END $$;
UPDATE "PayrollRun" SET "status"='APPROVED',"approvedAt"=now(),"approvedByUserId"='30000000-0000-4000-8000-000000000002' WHERE "id"='73000000-0000-4000-8000-000000000001';
DO $$ DECLARE rejected boolean:=false; BEGIN
 BEGIN
  UPDATE "PayrollRun" SET "status"='PAID',"paidAt"=now(),"paidByUserId"="approvedByUserId" WHERE "id"='73000000-0000-4000-8000-000000000001';
 EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Payroll approver unexpectedly settled the same run'; END IF;
END $$;
UPDATE "PayrollRun" SET "status"='PAID',"paidAt"=now(),"paidByUserId"='30000000-0000-4000-8000-000000000003' WHERE "id"='73000000-0000-4000-8000-000000000001';
ROLLBACK;