BEGIN;
INSERT INTO public."Organization" ("id","name","slug","updatedAt")
VALUES ('91000000-0000-4000-8000-000000000001','Finance notification integration','finance-notification-integration',now());
INSERT INTO public."User" ("id","email","displayName") VALUES
 ('92000000-0000-4000-8000-000000000001','finance.parent.one@example.invalid','Parent One'),
 ('92000000-0000-4000-8000-000000000002','finance.parent.two@example.invalid','Parent Two'),
 ('92000000-0000-4000-8000-000000000003','finance.staff@example.invalid','Finance Staff'),
 ('92000000-0000-4000-8000-000000000004','finance.student@example.invalid','Student Account');
INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
 ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','ACTIVE'),
 ('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000002','ACTIVE'),
 ('93000000-0000-4000-8000-000000000003','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000003','ACTIVE'),
 ('93000000-0000-4000-8000-000000000004','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000004','ACTIVE');
INSERT INTO public."Guardian" ("id","organizationId","firstName","lastName") VALUES
 ('94000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','Parent','One'),
 ('94000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','Parent','Two');
INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName") VALUES
 ('95000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','KLS-LN222222','Test','Student');
INSERT INTO public."StudentGuardian" ("organizationId","studentId","guardianId","relationship","isPrimary") VALUES
 ('91000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000001','Parent',true),
 ('91000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000002','Parent',false);
INSERT INTO public."ParentPortalLink" ("id","organizationId","guardianId","userId","status","createdByUserId") VALUES
 ('96000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','ACTIVE','92000000-0000-4000-8000-000000000003'),
 ('96000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000002','ACTIVE','92000000-0000-4000-8000-000000000003');
INSERT INTO public."StudentPortalLink" ("id","organizationId","studentId","userId","createdByUserId","status")
VALUES ('96000000-0000-4000-8000-000000000003','91000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000004','92000000-0000-4000-8000-000000000003','ACTIVE');
INSERT INTO public."AcademicYear" ("id","organizationId","name","startsOn","endsOn","status") VALUES
 ('97000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','2026-2027','2026-09-01','2027-06-30','ACTIVE');
INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","name","code","gradeLevel") VALUES
 ('98000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','97000000-0000-4000-8000-000000000001','Classe test','FIN-TEST','Primaire');
INSERT INTO public."StudentEnrollment" ("id","organizationId","studentId","academicYearId","schoolClassId","status") VALUES
 ('99000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000001','97000000-0000-4000-8000-000000000001','98000000-0000-4000-8000-000000000001','ACTIVE');

SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','91000000-0000-4000-8000-000000000001',true),
       set_config('app.current_user_id','92000000-0000-4000-8000-000000000003',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000003',true);

-- Parent two explicitly opts out; parent one keeps the default opt-in.
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000002',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000002',true);
INSERT INTO public."NotificationPreference" ("organizationId","userId","finance")
VALUES ('91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000002',false);

SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000003',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000003',true);
-- Finance ledger tables are intentionally not granted to the generic runtime role.
-- Execute finance fixture writes as the migration owner; keep recipient checks under runtime RLS.
RESET ROLE;
INSERT INTO public."FinanceAccount" ("id","organizationId","name","type","currency","openingBalance")
VALUES ('a1000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','Caisse test','CASH','HTG',0);
INSERT INTO public."SchoolFee" ("id","organizationId","academicYearId","name","amount","currency","dueDate","createdByUserId")
VALUES ('a2000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','97000000-0000-4000-8000-000000000001','Frais test',1000,'HTG',CURRENT_DATE+7,'92000000-0000-4000-8000-000000000003');
INSERT INTO public."StudentInvoice" ("id","organizationId","enrollmentId","feeId","invoiceNumber","amount","currency","dueDate","createdByUserId")
VALUES ('a3000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','99000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','FAC-TEST-001',1000,'HTG',CURRENT_DATE+7,'92000000-0000-4000-8000-000000000003');
SET LOCAL ROLE klarysmart_runtime;

-- Notification SELECT is recipient-only, so inspect as each parent.
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000001',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000001',true);
DO $invoice_notification$ BEGIN
  IF (SELECT count(*) FROM public."Notification" WHERE "category"='FINANCE')<>1 THEN
    RAISE EXCEPTION 'New invoice must notify the linked parent with default preferences';
  END IF;
  IF EXISTS (SELECT 1 FROM public."Notification" WHERE "category"='FINANCE' AND "href"<>'/portail/parents') THEN
    RAISE EXCEPTION 'Finance notifications must open the parent portal';
  END IF;
END $invoice_notification$;
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000002',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000002',true);
DO $invoice_opt_out$ BEGIN
  IF (SELECT count(*) FROM public."Notification" WHERE "category"='FINANCE')<>0 THEN
    RAISE EXCEPTION 'Finance opt-out must suppress invoice notifications';
  END IF;
END $invoice_opt_out$;

-- Staff records a partial payment; the trigger computes the remaining balance.
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000003',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000003',true);
RESET ROLE;
INSERT INTO public."SchoolPayment" ("id","organizationId","invoiceId","accountId","receiptNumber","amount","currency","method","receivedByUserId")
VALUES ('a4000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','REC-TEST-001',250,'HTG','CASH','92000000-0000-4000-8000-000000000003');
SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000001',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000001',true);
DO $partial_payment_notification$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."Notification" WHERE "category"='FINANCE' AND "title"='Paiement partiel enregistré') THEN
    RAISE EXCEPTION 'Partial payment must notify the linked parent';
  END IF;
  IF (SELECT count(*) FROM public."Notification" WHERE "category"='FINANCE')<>2 THEN
    RAISE EXCEPTION 'Invoice and partial-payment notifications must be distinct';
  END IF;
END $partial_payment_notification$;

-- The final payment must generate a separate settlement notification.
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000003',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000003',true);
RESET ROLE;
INSERT INTO public."SchoolPayment" ("id","organizationId","invoiceId","accountId","receiptNumber","amount","currency","method","receivedByUserId")
VALUES ('a4000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','REC-TEST-002',750,'HTG','CASH','92000000-0000-4000-8000-000000000003');
SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000001',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000001',true);
DO $paid_notification$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."Notification" WHERE "category"='FINANCE' AND "title"='Facture réglée') THEN
    RAISE EXCEPTION 'Final payment must notify that the invoice is settled';
  END IF;
  IF (SELECT count(*) FROM public."Notification" WHERE "category"='FINANCE')<>3 THEN
    RAISE EXCEPTION 'Expected invoice, partial-payment and settled notifications';
  END IF;
END $paid_notification$;
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000002',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000002',true);
DO $paid_opt_out$ BEGIN
  IF (SELECT count(*) FROM public."Notification" WHERE "category"='FINANCE')<>0 THEN
    RAISE EXCEPTION 'Opted-out parent must not receive finance notifications';
  END IF;
END $paid_opt_out$;

-- The linked student account is never a recipient of family billing notifications.
SELECT set_config('app.current_user_id','92000000-0000-4000-8000-000000000004',true),
       set_config('app.current_membership_id','93000000-0000-4000-8000-000000000004',true);
DO $student_privacy$ BEGIN
  IF (SELECT count(*) FROM public."Notification" WHERE "category"='FINANCE')<>0 THEN
    RAISE EXCEPTION 'Student account must never receive family finance notifications';
  END IF;
END $student_privacy$;
ROLLBACK;
