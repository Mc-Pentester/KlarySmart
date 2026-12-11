-- Phase 9.3 schema and tenant boundary integration checks.
BEGIN;
DO $staff_attendance_schema$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname='StaffAttendanceStatus') THEN RAISE EXCEPTION 'StaffAttendanceStatus enum missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='StaffAttendanceRecord') THEN RAISE EXCEPTION 'StaffAttendanceRecord table missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='StaffAttendance_org_staff_date_key') THEN RAISE EXCEPTION 'Unique daily attendance constraint missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='StaffAttendanceRecord' AND policyname='StaffAttendance_tenant_isolation') THEN RAISE EXCEPTION 'Staff attendance tenant RLS policy missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public."Permission" WHERE "key"='staff.attendance.read') OR NOT EXISTS (SELECT 1 FROM public."Permission" WHERE "key"='staff.attendance.create') OR NOT EXISTS (SELECT 1 FROM public."Permission" WHERE "key"='staff.attendance.update') THEN RAISE EXCEPTION 'Staff attendance permissions missing'; END IF;
END $staff_attendance_schema$;
ROLLBACK;
