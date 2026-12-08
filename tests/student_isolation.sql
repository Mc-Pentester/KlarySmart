BEGIN;

INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
 ('b1000000-0000-4000-8000-000000000001','Student Tenant A','student-tenant-a',now()),
 ('b1000000-0000-4000-8000-000000000002','Student Tenant B','student-tenant-b',now());

INSERT INTO public."Student" ("id","organizationId","admissionNumber","firstName","lastName") VALUES
 ('b2000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','A-001','Élève','Tenant A'),
 ('b2000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','B-001','Élève','Tenant B');

INSERT INTO public."Guardian" ("id","organizationId","firstName","lastName") VALUES
 ('b3000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','Parent','Tenant A'),
 ('b3000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','Parent','Tenant B');

INSERT INTO public."StudentGuardian" ("organizationId","studentId","guardianId","relationship") VALUES
 ('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000001','Parent'),
 ('b1000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000002','Parent');

SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','b1000000-0000-4000-8000-000000000001',true);

DO $student_rls$
DECLARE student_count integer; guardian_count integer; link_count integer; denied boolean := false;
BEGIN
 SELECT count(*) INTO student_count FROM public."Student";
 SELECT count(*) INTO guardian_count FROM public."Guardian";
 SELECT count(*) INTO link_count FROM public."StudentGuardian";
 IF student_count<>1 OR guardian_count<>1 OR link_count<>1 THEN
  RAISE EXCEPTION 'Student/guardian RLS leaked rows across organizations';
 END IF;

 BEGIN
  INSERT INTO public."Student" ("id","organizationId","admissionNumber","firstName","lastName")
  VALUES ('b2000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000002','A-002','Intrusion','Test');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'Runtime inserted a student into another tenant'; END IF;

 denied:=false;
 BEGIN
  INSERT INTO public."StudentGuardian" ("organizationId","studentId","guardianId","relationship")
  VALUES ('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000002','Parent');
 EXCEPTION WHEN foreign_key_violation OR insufficient_privilege THEN denied:=true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'Cross-tenant guardian link unexpectedly succeeded'; END IF;
END
$student_rls$;

ROLLBACK;
