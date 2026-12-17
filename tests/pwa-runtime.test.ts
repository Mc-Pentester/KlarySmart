import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");
const ORIGIN = "https://school.example.test";
const OFFLINE_HTML = [
  '<html><head><link rel="stylesheet" href="/_next/static/css/offline.css"></head>',
  '<body><script src="/_next/static/chunks/offline.js"></script></body></html>',
].join("");

function basicResponse(body: string) {
  const response = new Response(body);
  // Node's Response.type is "default"; a same-origin browser fetch is "basic".
  return new Proxy(response, {
    get(target, key) {
      if (key === "type") return "basic";
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function cacheKey(request: Request | string) {
  return new URL(typeof request === "string" ? request : request.url, ORIGIN).pathname;
}

function createWorker(fetchImpl: (request: Request | string) => Promise<Response>) {
  const listeners = new Map<string, (event: any) => void>();
  const entries = new Map<string, Response>();
  const names = new Set(["klarysmart-static-old"]);
  const cache = {
    async match(request: Request | string) {
      return entries.get(cacheKey(request))?.clone();
    },
    async put(request: Request | string, response: Response) {
      entries.set(cacheKey(request), response.clone());
    },
  };
  const caches = {
    async open(_name: string) { return cache; },
    async match(request: Request | string) { return cache.match(request); },
    async keys() { return [...names]; },
    async delete(name: string) { names.delete(name); return true; },
  };
  const self = {
    location: { origin: ORIGIN },
    clients: { async claim() {} },
    addEventListener(type: string, fn: (event: any) => void) { listeners.set(type, fn); },
    skipWaiting() {},
  };
  runInNewContext(source, { self, caches, fetch: fetchImpl, URL, Request, Response });
  return { listeners, entries, names };
}

test("install precaches the offline shell and its referenced assets, then removes obsolete caches", async () => {
  const w = createWorker(async (request) => {
    const path = typeof request === "string" ? request : new URL(request.url).pathname;
    return basicResponse(path === "/hors-ligne" ? OFFLINE_HTML : "asset:" + path);
  });
  let task: Promise<void> | undefined;
  w.listeners.get("install")!({ waitUntil(p: Promise<void>) { task = p; } });
  await task;

  assert.ok(w.entries.has("/hors-ligne"));
  assert.ok(w.entries.has("/brand/klarysmart-logo.svg"));
  assert.ok(w.entries.has("/_next/static/css/offline.css"));
  assert.ok(w.entries.has("/_next/static/chunks/offline.js"));

  w.listeners.get("activate")!({ waitUntil(p: Promise<void>) { task = p; } });
  await task;
  assert.equal(w.names.has("klarysmart-static-old"), false);
});

test("offline navigation serves the cached shell and resumes normal navigation after network recovery", async () => {
  let online = false;
  const w = createWorker(async (request) => {
    if (typeof request !== "string" && !online) throw new TypeError("offline");
    const path = typeof request === "string" ? request : new URL(request.url).pathname;
    return basicResponse(path === "/hors-ligne" ? OFFLINE_HTML : "network-restored");
  });
  let task: Promise<void> | undefined;
  w.listeners.get("install")!({ waitUntil(p: Promise<void>) { task = p; } });
  await task;

  let response: Promise<Response> | undefined;
  const navigate = (path: string) => w.listeners.get("fetch")!({
    request: { url: ORIGIN + path, method: "GET", mode: "navigate" } as Request,
    respondWith(p: Promise<Response>) { response = p; },
  });

  navigate("/secret/student-records");
  assert.equal(await (await response!).text(), OFFLINE_HTML);
  assert.equal(w.entries.has("/secret/student-records"), false);

  online = true;
  response = undefined;
  navigate("/secret/student-records");
  assert.equal(await (await response!).text(), "network-restored");
  assert.equal(w.entries.has("/secret/student-records"), false);
});

test("API requests are not intercepted or cached", () => {
  const w = createWorker(async () => basicResponse("private"));
  let intercepted = false;
  w.listeners.get("fetch")!({
    request: new Request(ORIGIN + "/api/school/students"),
    respondWith() { intercepted = true; },
  });
  assert.equal(intercepted, false);
  assert.equal(w.entries.has("/api/school/students"), false);
});

test("static assets are cached while successful navigations remain network-only", async () => {
  const w = createWorker(async (request) => {
    const path = typeof request === "string" ? request : new URL(request.url).pathname;
    return basicResponse("network:" + path);
  });
  let response: Promise<Response> | undefined;

  w.listeners.get("fetch")!({
    request: new Request(ORIGIN + "/_next/static/chunks/app.js"),
    respondWith(p: Promise<Response>) { response = p; },
  });
  assert.equal(await (await response!).text(), "network:/_next/static/chunks/app.js");
  assert.ok(w.entries.has("/_next/static/chunks/app.js"));

  response = undefined;
  w.listeners.get("fetch")!({
    request: { url: ORIGIN + "/dashboard", method: "GET", mode: "navigate" } as Request,
    respondWith(p: Promise<Response>) { response = p; },
  });
  assert.equal(await (await response!).text(), "network:/dashboard");
  assert.equal(w.entries.has("/dashboard"), false);
});
