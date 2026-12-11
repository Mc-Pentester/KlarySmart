import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

class ArchitectureContractTests(unittest.TestCase):
    def test_required_docs_exist(self):
        for path in ("README.md", "docs/ARCHITECTURE.md", "docs/SECURITY.md", "docs/DEPLOYMENT.md"):
            self.assertTrue((ROOT / path).is_file(), path)

    def test_schema_contains_tenant_and_sync_primitives(self):
        schema = (ROOT / "prisma/schema.prisma").read_text(encoding="utf-8")
        for token in ("model Organization", "model Membership", "model Device", "model SyncOperation", "model SyncCursor", "model AuditEvent", "idempotencyKey", "payloadHash"):
            self.assertIn(token, schema)

    def test_user_model_does_not_store_password_hash(self):
        schema = (ROOT / "prisma/schema.prisma").read_text(encoding="utf-8")
        user_model = schema.split("model User {", 1)[1].split("\n}", 1)[0]
        self.assertNotIn("passwordHash", user_model)
        self.assertIn("model AuthCredential {", schema)
        credential_model = schema.split("model AuthCredential {", 1)[1].split("\n}", 1)[0]
        self.assertIn("passwordHash", credential_model)

    def test_identity_rls_migration_exists(self):
        sql = (ROOT / "prisma/migrations/20261207000100_identity_rls_hardening/migration.sql").read_text(encoding="utf-8")
        self.assertIn('ALTER TABLE "User" FORCE ROW LEVEL SECURITY', sql)
        self.assertIn('"User_tenant_select"', sql)
        self.assertIn('"User_server_insert"', sql)

    def test_attendance_records_are_tenant_scoped_and_auditable(self):
        schema = (ROOT / "prisma/schema.prisma").read_text(encoding="utf-8")
        migration = (ROOT / "prisma/migrations/20261210000200_attendance_records/migration.sql").read_text(encoding="utf-8")
        self.assertIn("model AttendanceRecord", schema)
        self.assertIn("attendanceRecords AttendanceRecord[]", schema)
        self.assertIn('ALTER TABLE public."AttendanceRecord" ENABLE ROW LEVEL SECURITY', migration)
        self.assertIn('ALTER TABLE public."AttendanceRecord" FORCE ROW LEVEL SECURITY', migration)
        self.assertIn('"AttendanceRecord_tenant_isolation"', migration)

    def test_rls_integration_test_exists(self):
        sql = (ROOT / "tests/rls_isolation.sql").read_text(encoding="utf-8")
        self.assertIn("SET LOCAL ROLE klarysmart_runtime", sql)
        self.assertIn("Cross-tenant data is visible", sql)

    def test_permission_catalogue_seeds_are_transaction_scoped(self):
        migrations = sorted((ROOT / "prisma/migrations").glob("*/migration.sql"))
        for path in migrations:
            sql = path.read_text(encoding="utf-8")
            insert_match = re.search(r'INSERT\s+INTO\s+(?:public\.)?"Permission"', sql, re.IGNORECASE)
            if not insert_match:
                continue
            insert = insert_match.group(0)
            policy = 'CREATE POLICY "Permission_catalog_migration_insert"'
            drop = 'DROP POLICY "Permission_catalog_migration_insert"'
            self.assertIn(policy, sql, str(path))
            self.assertIn(drop, sql, str(path))
            self.assertLess(sql.index("BEGIN;"), sql.index(policy), str(path))
            self.assertLess(sql.index(policy), sql.index(insert), str(path))
            self.assertLess(sql.index(insert), sql.index(drop), str(path))
            self.assertLess(sql.index(drop), sql.index("COMMIT;"), str(path))

    def test_role_permission_backfills_are_transaction_scoped(self):
        migrations = sorted((ROOT / "prisma/migrations").glob("*/migration.sql"))
        for path in migrations:
            sql = path.read_text(encoding="utf-8")
            insert_match = re.search(r'INSERT\s+INTO\s+(?:public\.)?"RolePermission"', sql, re.IGNORECASE)
            if not insert_match:
                continue
            insert = insert_match.group(0)
            required = (
                'CREATE POLICY "Role_migration_seed_select"',
                'CREATE POLICY "RolePermission_migration_seed_insert"',
                'DROP POLICY "RolePermission_migration_seed_insert"',
                'DROP POLICY "Role_migration_seed_select"',
            )
            for token in required:
                self.assertIn(token, sql, str(path))
            self.assertLess(sql.index("BEGIN;"), sql.index(required[0]), str(path))
            self.assertLess(sql.index(required[0]), sql.index(insert), str(path))
            self.assertLess(sql.index(insert), sql.index(required[2]), str(path))
            self.assertLess(sql.index(required[2]), sql.index("COMMIT;"), str(path))

    def test_auth_definer_function_acl_changes_run_as_owner(self):
        migration_paths = (
            "prisma/migrations/20261208000200_authentication_persistence/migration.sql",
            "prisma/migrations/20261208000400_auth_login_rate_limit/migration.sql",
            "prisma/migrations/20261208000600_auth_rate_limit_cleanup/migration.sql",
            "prisma/migrations/20261213000900_communication_preference_delivery/migration.sql",
            "prisma/migrations/20261213001000_private_message_thread_guard/migration.sql",
            "prisma/migrations/20261213001100_communication_delivery_hardening/migration.sql",
        )
        for relative_path in migration_paths:
            sql = (ROOT / relative_path).read_text(encoding="utf-8")
            self.assertIn("SET ROLE klarysmart_auth_definer;", sql, relative_path)
            self.assertIn("RESET ROLE;", sql, relative_path)

if __name__ == "__main__":
    unittest.main()
