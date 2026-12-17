/* KlarySmart PWA: keep the local student workspace shell usable without the server.
 * Authenticated HTML, API responses, and school records are never cached.
 */
const CACHE_NAME = "klarysmart-static-v3";
const OFFLINE_URL = "/hors-ligne";
const STATIC_PREFIX = "/_next/static/";
const CORE_ASSETS = ["/brand/klarysmart-logo.svg"];

async function cacheShellAndDependencies(cache) {
  const shellResponse = await fetch(OFFLINE_URL, { cache: "reload" });
  if (!shellResponse.ok || shellResponse.type !== "basic") {
    throw new Error("OFFLINE_SHELL_PRECACHE_FAILED");
  }

  await cache.put(OFFLINE_URL, shellResponse.clone());
  const html = await shellResponse.text();
  const assetUrls = new Set(CORE_ASSETS.map((path) => new URL(path, self.location.origin).href));

  // The offline route is a statically rendered Next.js page. Pre-cache the
  // exact CSS and JavaScript URLs referenced by its HTML so it can hydrate
  // after the school server has been stopped.
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/gi)) {
    try {
      const assetUrl = new URL(match[1], self.location.origin);
      if (
        assetUrl.origin === self.location.origin &&
        (assetUrl.pathname.startsWith(STATIC_PREFIX) || assetUrl.pathname.startsWith("/brand/"))
      ) {
        assetUrls.add(assetUrl.href);
      }
    } catch {
      // Ignore malformed or non-URL HTML attributes.
    }
  }

  await Promise.all([...assetUrls].map(async (assetUrl) => {
    try {
      const response = await fetch(assetUrl, { cache: "reload" });
      if (response.ok && response.type === "basic") {
        await cache.put(assetUrl, response);
      }
    } catch {
      // A non-essential asset must not prevent the offline shell from installing.
    }
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cacheShellAndDependencies(cache)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith("klarysmart-static-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Never cache API traffic, authenticated pages, or responses containing
  // student records, financial information, or session context.
  if (url.pathname.startsWith("/api/")) return;

  const isStaticAsset =
    url.pathname.startsWith(STATIC_PREFIX) ||
    url.pathname.startsWith("/brand/");

  if (isStaticAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;

      try {
        const response = await fetch(request);
        if (response.ok && response.type === "basic") {
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        return new Response("Ressource non disponible hors ligne.", {
          status: 503,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }
    })());
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const offlineShell = await cache.match(OFFLINE_URL);
        return offlineShell || new Response("Espace hors ligne non initialisé sur cet appareil.", {
          status: 503,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }),
    );
  }
});
