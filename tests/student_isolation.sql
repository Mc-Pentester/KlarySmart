BEGIN;

INSERT INTO public."User" ("id","email","displayName") VALUES
 ('30000000-0000-4000-8000-000000000001','student-a@example.test','Student A'),
 ('30000000-0000-4000-8000-000000000002','student-b@example.test','Student B');

INSERT INTO public."Organization" ("id","name","slug","updatedAt") VALUES
 ('b1000000-0000-4000-8000-000000000001','Student Tenant A','student-tenant-a',now()),
 ('b1000000-0000-4000-8000-000000000002','Student Tenant B','student-tenant-b',now());

INSERT INTO public."Membership" ("id","organizationId","userId","status") VALUES
 ('b8000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','ACTIVE'),
 ('b8000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','ACTIVE');

INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName") VALUES
 ('b2000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','KLS-AAAA2222','Élève','Tenant A'),
 ('b2000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','KLS-BBBB2222','Élève','Tenant B');

INSERT INTO public."StudentPortalLink" ("id","organizationId","studentId","userId","createdByUserId") VALUES
 ('b9000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001'),
 ('b9000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002');

INSERT INTO public."Guardian" ("id","organizationId","firstName","lastName") VALUES
 ('b3000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','Parent','Tenant A'),
 ('b3000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','Parent','Tenant B');

INSERT INTO public."ParentPortalLink" ("id","organizationId","guardianId","userId","createdByUserId") VALUES
 ('ba000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001'),
 ('ba000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002');

INSERT INTO public."StudentGuardian" ("organizationId","studentId","guardianId","relationship") VALUES
 ('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000001','Parent'),
 ('b1000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000002','Parent');


INSERT INTO public."AcademicYear" ("id","organizationId","name","startsOn","endsOn","status") VALUES
 ('b4000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','2026-2027','2026-09-01','2027-06-30','ACTIVE'),
 ('b4000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','2026-2027','2026-09-01','2027-06-30','ACTIVE');
INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","name","code","educationStage","gradeLevel") VALUES
 ('b5000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000001','Classe A','A1','FUNDAMENTAL_1','1ère AF'),
 ('b5000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','b4000000-0000-4000-8000-000000000002','Classe B','B1','FUNDAMENTAL_1','1ère AF');
INSERT INTO public."StudentEnrollment" ("id","organizationId","studentId","academicYearId","schoolClassId") VALUES
 ('b6000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000001','b5000000-0000-4000-8000-000000000001'),
 ('b6000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000002','b4000000-0000-4000-8000-000000000002','b5000000-0000-4000-8000-000000000002');
INSERT INTO public."AttendanceSheet" ("id","organizationId","schoolClassId","attendanceDate","recordedByUserId") VALUES
 ('ba000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','b5000000-0000-4000-8000-000000000001','2026-12-10','30000000-0000-4000-8000-000000000001'),
 ('ba000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','b5000000-0000-4000-8000-000000000002','2026-12-10','30000000-0000-4000-8000-000000000002');
INSERT INTO public."AttendanceRecord" ("id","organizationId","sheetId","enrollmentId","attendanceDate","status","recordedByUserId") VALUES
 ('b7000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','ba000000-0000-4000-8000-000000000001','b6000000-0000-4000-8000-000000000001','2026-12-10','PRESENT','30000000-0000-4000-8000-000000000001'),
 ('b7000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','ba000000-0000-4000-8000-000000000002','b6000000-0000-4000-8000-000000000002','2026-12-10','ABSENT','30000000-0000-4000-8000-000000000002');

SET LOCAL ROLE klarysmart_runtime;
SELECT set_config('app.current_organization_id','b1000000-0000-4000-8000-000000000001',true);

DO $student_rls$
DECLARE student_count integer; guardian_count integer; link_count integer; attendance_count integer; student_portal_count integer; parent_portal_count integer; denied boolean := false;
BEGIN
 SELECT count(*) INTO student_count FROM public."Student";
 SELECT count(*) INTO guardian_count FROM public."Guardian";
 SELECT count(*) INTO link_count FROM public."StudentGuardian";
 SELECT count(*) INTO attendance_count FROM public."AttendanceRecord";
 SELECT count(*) INTO student_portal_count FROM public."StudentPortalLink";
 SELECT count(*) INTO parent_portal_count FROM public."ParentPortalLink";
 IF student_count<>1 OR guardian_count<>1 OR link_count<>1 OR attendance_count<>1 OR student_portal_count<>1 OR parent_portal_count<>1 THEN
  RAISE EXCEPTION 'Student/guardian/attendance/student/parent portal RLS leaked rows across organizations';
 END IF;

 BEGIN
  INSERT INTO public."Student" ("id","organizationId","studentCode","firstName","lastName")
  VALUES ('b2000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000002','KLS-CCCC2222','Intrusion','Test');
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

 denied:=false;
 BEGIN
  INSERT INTO public."AttendanceRecord" ("id","organizationId","enrollmentId","attendanceDate","status","recordedByUserId")
  VALUES ('b7000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000002','b6000000-0000-4000-8000-000000000002','2026-12-11','PRESENT','30000000-0000-4000-8000-000000000001');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'Runtime inserted an attendance record into another tenant'; END IF;

 denied:=false;
 BEGIN
  INSERT INTO public."StudentPortalLink" ("id","organizationId","studentId","userId","createdByUserId")
  VALUES ('b9000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'Runtime inserted a student portal link into another tenant'; END IF;

 denied:=false;
 BEGIN
  INSERT INTO public."ParentPortalLink" ("id","organizationId","guardianId","userId","createdByUserId")
  VALUES ('ba000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'Runtime inserted a parent portal link into another tenant'; END IF;
END
$student_rls$;

ROLLBACK;
