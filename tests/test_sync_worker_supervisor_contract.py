from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class SyncWorkerSupervisorContractTests(unittest.TestCase):
    def setUp(self):
        self.script = (
            ROOT / "scripts" / "windows" / "run-sync-worker-supervisor.ps1"
        ).read_text(encoding="utf-8-sig")

    def test_named_mutex_prevents_duplicate_supervisors(self):
        mutex_acquire = self.script.index("$SupervisorMutex.WaitOne(0)")
        worker_start = self.script.index("Start-Process @startParameters")
        self.assertIn('Global\\KlarySmart.SyncWorkerSupervisor', self.script)
        self.assertIn("if (-not $MutexAcquired)", self.script)
        self.assertLess(mutex_acquire, worker_start)
        self.assertIn("$SupervisorMutex.ReleaseMutex()", self.script)

    def test_shutdown_cleanup_runs_from_finally(self):
        self.assertIn("finally {", self.script)
        self.assertIn("Stop-WorkerProcessTree", self.script)
        self.assertIn("$script:WorkerProcess.Dispose()", self.script)
        self.assertIn("$SupervisorMutex.Dispose()", self.script)

    def test_shutdown_terminates_node_watch_process_tree(self):
        self.assertIn('"/PID", [string]$script:WorkerProcess.Id, "/T", "/F"', self.script)
        self.assertIn("taskkill.exe", self.script)
        self.assertIn("WaitForExit(10000)", self.script)

    def test_worker_configuration_and_log_retention_remain_present(self):
        self.assertIn('"--env-file-if-exists=.env"', self.script)
        self.assertIn('"--env-file-if-exists=.env.local"', self.script)
        self.assertIn('"--watch"', self.script)
        self.assertIn("Sort-Object -Unique -Descending", self.script)
        self.assertIn("Select-Object -Skip 20", self.script)


if __name__ == "__main__":
    unittest.main()
