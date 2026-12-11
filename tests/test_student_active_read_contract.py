from pathlib import Path
import unittest


class StudentActiveReadContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = (Path(__file__).resolve().parents[1] / "src/school/students.ts").read_text(encoding="utf-8")

    def test_student_list_and_count_exclude_tombstones(self):
        self.assertGreaterEqual(self.source.count('s."deletedAt" IS NULL'), 2)

    def test_guardian_list_requires_active_student(self):
        self.assertIn('AND EXISTS (SELECT 1 FROM public."Student" s', self.source)
        self.assertIn('s."deletedAt" IS NULL)', self.source)

    def test_student_update_excludes_tombstones(self):
        self.assertIn('AND "deletedAt" IS NULL', self.source)

    def test_guardian_creation_excludes_tombstones(self):
        self.assertIn('AND "deletedAt" IS NULL', self.source)


if __name__ == "__main__":
    unittest.main()
