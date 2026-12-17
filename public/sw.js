/* KlarySmart service worker: cache only versioned static assets.
 * Authenticated HTML, API responses, and user data are never cached.
 */
const CACHE_NAME = "klarysmart-static-v2";
const OFFLINE_URL = "/hors-ligne";
const STATIC_PREFIX = "/_next/static/";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll([OFFLINE_URL, "/icon.svg", "/manifest.webmanifest"])),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith("klarysmart-") && key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Never cache API traffic, authenticated pages, or responses that may contain
  // school records, minors' data, financial information, or session context.
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith(STATIC_PREFIX) || url.pathname === "/icon.svg" || url.pathname === "/manifest.webmanifest") {
    const assetResponse = caches.match(request).then(async (cached) => {
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          await caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      } catch {
        // A static asset may not have been cached before the connection failed.
        // Return a controlled response instead of rejecting the service-worker
        // fetch event and producing an unhandled "Failed to fetch" error.
        return new Response("Ressource indisponible hors ligne.", {
          status: 503,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }
    });
    event.respondWith(assetResponse);
    // Register lifetime extension synchronously during fetch dispatch.
    event.waitUntil(assetResponse.then(() => undefined).catch(() => undefined));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const offline = await caches.match(OFFLINE_URL);
        return offline || new Response("Connexion indisponible.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
        });
      }),
    );
  }
});
