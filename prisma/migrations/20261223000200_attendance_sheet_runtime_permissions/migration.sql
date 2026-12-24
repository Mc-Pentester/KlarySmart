-- Grant the runtime role the minimum DML privileges required by tenant-scoped
-- attendance snapshot and attendance-sheet synchronization operations.
-- Row-level security remains enabled and forced; tenant isolation is unchanged.
BEGIN;

GRANT SELECT, INSERT, UPDATE
ON TABLE public."AttendanceSheet"
TO klarysmart_runtime;

COMMIT;
