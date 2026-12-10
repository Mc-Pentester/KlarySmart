import pathlib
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

if __name__ == "__main__":
    unittest.main()
