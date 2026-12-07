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
