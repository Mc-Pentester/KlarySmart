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

    def test_rls_uses_transaction_local_context(self):
        sql = (ROOT / "prisma/migrations/20261206000100_foundation/migration.sql").read_text(encoding="utf-8")
        self.assertIn("ENABLE ROW LEVEL SECURITY", sql)
        self.assertIn("FORCE ROW LEVEL SECURITY", sql)
        self.assertIn("app.current_organization_id", sql)
        self.assertIn("true)", sql)

if __name__ == "__main__":
    unittest.main()
