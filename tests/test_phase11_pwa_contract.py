from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class Phase11PwaContractTests(unittest.TestCase):
    def test_manifest_declares_installable_school_app(self):
        manifest = (ROOT / "app" / "manifest.ts").read_text(encoding="utf-8")
        self.assertIn('display: "standalone"', manifest)
        self.assertIn('start_url: "/"', manifest)
        self.assertIn('lang: "fr"', manifest)

    def test_service_worker_never_caches_api_or_private_pages(self):
        worker = (ROOT / "public" / "sw.js").read_text(encoding="utf-8")
        self.assertIn('url.pathname.startsWith("/api/")', worker)
        self.assertIn('if (request.mode === "navigate")', worker)
        self.assertIn("OFFLINE_URL", worker)
        self.assertNotIn("caches.put(request, response)", worker)

    def test_service_worker_caches_only_static_assets_and_offline_fallback(self):
        worker = (ROOT / "public" / "sw.js").read_text(encoding="utf-8")
        self.assertIn('url.pathname.startsWith(STATIC_PREFIX)', worker)
        self.assertIn('url.pathname.startsWith("/brand/")', worker)
        self.assertIn('const CORE_ASSETS = ["/brand/klarysmart-logo.svg"]', worker)
        self.assertIn('const OFFLINE_URL = "/hors-ligne"', worker)
        self.assertIn("cacheShellAndDependencies(cache)", worker)
        self.assertNotIn('url.pathname === "/icon.svg"', worker)

    def test_registration_is_progressive_and_secure_context_only(self):
        registration = (ROOT / "app" / "components" / "pwa-register.tsx").read_text(encoding="utf-8")
        self.assertIn('"serviceWorker" in navigator', registration)
        self.assertIn("window.isSecureContext", registration)
        self.assertIn('window.addEventListener("offline"', registration)


if __name__ == "__main__":
    unittest.main()
