import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");
function createWorker(fetchImpl: (request: Request) => Promise<Response>) {
  const listeners = new Map<string, (event: any) => void>(), entries = new Map<string, Response>(), names = new Set(["klarysmart-static-old"]);
  const cache = {
    async addAll(urls: string[]) { for (const url of urls) entries.set(url, new Response("cached:" + url)); },
    async match(request: Request | string) { const key = typeof request === "string" ? request : new URL(request.url).pathname; return entries.get(key)?.clone(); },
    async put(request: Request, response: Response) { entries.set(new URL(request.url).pathname, response.clone()); },
  };
  const caches = {
    async open(_name: string) { return cache; },
    async match(request: Request | string) { const key = typeof request === "string" ? request : new URL(request.url).pathname; return entries.get(key)?.clone(); },
    async keys() { return [...names]; },
    async delete(name: string) { names.delete(name); return true; },
  };
  const self = { location: { origin: "https://school.example.test" }, clients: { async claim() {} }, addEventListener(type: string, fn: (event: any) => void) { listeners.set(type, fn); }, skipWaiting() {} };
  runInNewContext(source, { self, caches, fetch: fetchImpl, URL, Request, Response });
  return { listeners, entries, names };
}
test("install precaches the offline shell and activation removes obsolete caches", async () => {
  const w=createWorker(async()=>new Response("network")); let task:Promise<void>|undefined;
  w.listeners.get("install")!({waitUntil(p:Promise<void>){task=p;}}); await task;
  assert.ok(w.entries.has("/hors-ligne")); assert.ok(w.entries.has("/icon.svg"));
  w.listeners.get("activate")!({waitUntil(p:Promise<void>){task=p;}}); await task;
  assert.equal(w.names.has("klarysmart-static-old"),false);
});
test("offline navigation serves fallback and resumes normal navigation after network recovery", async () => {
  let online=false;
  const w=createWorker(async()=>{if(!online)throw new TypeError("offline");return new Response("network-restored");});
  let task:Promise<void>|undefined;
  w.listeners.get("install")!({waitUntil(p:Promise<void>){task=p;}}); await task;
  let response:Promise<Response>|undefined;
  const navigate=(path:string)=>w.listeners.get("fetch")!({request:{url:"https://school.example.test"+path,method:"GET",mode:"navigate"} as Request,respondWith(p:Promise<Response>){response=p;}});
  navigate("/secret/student-records");
  assert.equal(await (await response!).text(),"cached:/hors-ligne");
  assert.equal(w.entries.has("/secret/student-records"),false);
  online=true; response=undefined; navigate("/secret/student-records");
  assert.equal(await (await response!).text(),"network-restored");
  assert.equal(w.entries.has("/secret/student-records"),false);
});
test("API requests are not intercepted or cached",()=>{
  const w=createWorker(async()=>new Response("private")); let intercepted=false;
  w.listeners.get("fetch")!({request:new Request("https://school.example.test/api/school/students"),respondWith(){intercepted=true;}});
  assert.equal(intercepted,false); assert.equal(w.entries.has("/api/school/students"),false);
});
test("static assets are cached while successful navigations remain network-only",async()=>{
  const w=createWorker(async req=>{
    const response=new Response("network:"+new URL(req.url).pathname);
    return new Proxy(response,{get(target,key){if(key==="type")return "basic";const value=Reflect.get(target,key,target);return typeof value==="function"?value.bind(target):value;}});
  }); let response:Promise<Response>|undefined;
  w.listeners.get("fetch")!({request:new Request("https://school.example.test/_next/static/chunks/app.js"),waitUntil(p:Promise<void>){void p;},respondWith(p:Promise<Response>){response=p;}});
  assert.equal(await (await response!).text(),"network:/_next/static/chunks/app.js"); await new Promise(r=>setImmediate(r)); assert.ok(w.entries.has("/_next/static/chunks/app.js"));
  w.listeners.get("fetch")!({request:{url:"https://school.example.test/dashboard",method:"GET",mode:"navigate"} as Request,respondWith(p:Promise<Response>){response=p;}});
  assert.equal(await (await response!).text(),"network:/dashboard"); assert.equal(w.entries.has("/dashboard"),false);
});
