\set ON_ERROR_STOP on

-- The runtime is a dedicated LOGIN role. It must never own tables, bypass RLS,
-- inherit privileged roles, or manage platform operators/global identities.
DO $$
DECLARE r record;
BEGIN
  SELECT rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole,
         rolreplication, rolbypassrls
    INTO r
    FROM pg_roles
   WHERE rolname = 'klarysmart_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Missing required LOGIN role: klarysmart_runtime';
  END IF;

  IF NOT r.rolcanlogin OR r.rolinherit OR r.rolsuper OR r.rolcreatedb
     OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls THEN
    RAISE EXCEPTION 'klarysmart_runtime must be LOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS';
  END IF;

  IF pg_has_role('klarysmart_runtime', 'klarysmart_provisioner', 'MEMBER')
     OR pg_has_role('klarysmart_runtime', 'klarysmart_platform_admin', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime role must not be a member of privileged roles';
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO klarysmart_runtime;

-- Tenant-scoped operational data. RLS remains mandatory and is evaluated for
-- every statement; these grants do not authorize cross-tenant access.
GRANT SELECT, INSERT, UPDATE ON TABLE public."Organization" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."Campus" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."Membership" TO klarysmart_runtime;
GRANT SELECT ON TABLE public."User" TO klarysmart_runtime;
GRANT SELECT ON TABLE public."Permission" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."Role" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."RolePermission" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."MembershipRole" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."Device" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."SyncOperation" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."SyncInboxOperation" TO klarysmart_runtime;
GRANT SELECT, INSERT ON TABLE public."SyncChange" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."SyncCursor" TO klarysmart_runtime;
GRANT SELECT, INSERT ON TABLE public."AuditEvent" TO klarysmart_runtime;

-- Explicitly deny any accidental broad grants from a prior/manual setup.
REVOKE ALL ON TABLE public."PlatformOperator" FROM klarysmart_runtime;
REVOKE INSERT, UPDATE, DELETE ON TABLE public."User", public."Permission"
  FROM klarysmart_runtime;
REVOKE DELETE ON TABLE public."Organization", public."Membership",
  public."SyncOperation", public."SyncChange", public."SyncInboxOperation", public."AuditEvent"
  FROM klarysmart_runtime;

\echo 'KlarySmart runtime grants applied. RLS and API authorization remain mandatory.'

-- Student records and guardians are tenant-scoped operational data.
GRANT SELECT, INSERT, UPDATE ON TABLE public."Student" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."Guardian" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."StudentGuardian" TO klarysmart_runtime;

-- Academic years, classes and student assignments remain tenant-scoped under RLS.
GRANT SELECT, INSERT, UPDATE ON TABLE public."AcademicYear" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."SchoolClass" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."StudentEnrollment" TO klarysmart_runtime;

-- Attendance sheets and records are tenant-scoped and protected by RLS and attendance permissions.
GRANT SELECT, INSERT, UPDATE ON TABLE public."AttendanceSheet" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."AttendanceRecord" TO klarysmart_runtime;

-- Subjects, class assignments, assessments and grades are tenant-scoped.
-- Publication and score invariants are additionally enforced by PostgreSQL triggers.
GRANT SELECT, INSERT, UPDATE ON TABLE public."Subject" TO klarysmart_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE public."ClassSubject" TO klarysmart_runtime;
-- Column-scoped UPDATE is required for SELECT ... FOR UPDATE and catalog tombstone/relink writes.
-- Keep the runtime role from modifying the association identity or tenant ownership.
GRANT UPDATE ("deletedAt", "syncVersion", "updatedAt") ON TABLE public."ClassSubject" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."Assessment" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."Grade" TO klarysmart_runtime;

-- Official report-card snapshots are writable only through authorized tenant routes.
GRANT SELECT, INSERT, UPDATE ON TABLE public."ReportCard" TO klarysmart_runtime;

-- Explicit account-link permissions for the read-only family/student portals.
GRANT SELECT, INSERT, UPDATE ON TABLE public."ParentPortalLink" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."StudentPortalLink" TO klarysmart_runtime;

-- Phase 8 communication records; tenant API authorization and RLS remain mandatory.
GRANT SELECT, INSERT, UPDATE ON TABLE public."Announcement" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."Notification" TO klarysmart_runtime;

-- Phase 9 staff directory; salary and payroll tables are deliberately not granted here.
GRANT SELECT, INSERT, UPDATE ON TABLE public."StaffMember" TO klarysmart_runtime;

-- Phase 9.2 staff contracts: operational contract data only, no payroll fields.
GRANT SELECT, INSERT, UPDATE ON TABLE public."StaffContract" TO klarysmart_runtime;
GRANT SELECT, INSERT ON TABLE public."StaffContractHistory" TO klarysmart_runtime;

-- Phase 9.3 staff attendance: tenant-scoped records; corrections are API-audited.
GRANT SELECT, INSERT, UPDATE ON TABLE public."StaffAttendanceRecord" TO klarysmart_runtime;

-- Phase 9.4 payroll: versioned salary and tax rules; immutable approved details.
GRANT SELECT, INSERT ON TABLE public."StaffPayProfile" TO klarysmart_runtime;
GRANT SELECT, INSERT ON TABLE public."PayrollRuleSet" TO klarysmart_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."PayrollRun" TO klarysmart_runtime;
GRANT SELECT, INSERT ON TABLE public."PayrollLine" TO klarysmart_runtime;
GRANT SELECT, INSERT ON TABLE public."PayrollHistory" TO klarysmart_runtime;

-- Version rollover may only close the previous effective range; salary and rule values remain immutable.
GRANT UPDATE ("effectiveTo") ON TABLE public."StaffPayProfile" TO klarysmart_runtime;
GRANT UPDATE ("effectiveTo") ON TABLE public."PayrollRuleSet" TO klarysmart_runtime;

-- Finance dashboards and school statistics are read-only for the tenant runtime.
-- Mutations remain behind separately authorized finance routes and are not
-- granted here; tenant isolation continues to be enforced by FORCE RLS.
GRANT SELECT ON TABLE public."FinanceAccount" TO klarysmart_runtime;
GRANT SELECT ON TABLE public."SchoolFee" TO klarysmart_runtime;
GRANT SELECT ON TABLE public."StudentInvoice" TO klarysmart_runtime;
GRANT SELECT ON TABLE public."SchoolPayment" TO klarysmart_runtime;
GRANT SELECT ON TABLE public."SchoolExpense" TO klarysmart_runtime;
GRANT SELECT ON TABLE public."FinanceLedgerEntry" TO klarysmart_runtime;
