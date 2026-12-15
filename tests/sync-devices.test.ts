import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncDeviceHandlers } from "../src/school/sync-devices.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";
const principal:AuthPrincipal={userId:"30000000-0000-4000-8000-000000000001",organizationId:"10000000-0000-4000-8000-000000000001",membershipId:"40000000-0000-4000-8000-000000000001",sessionId:"90000000-0000-4000-8000-000000000001"};
const device={id:"70000000-0000-4000-8000-000000000001",platform:"WEB",createdAt:"2026-12-10T00:00:00Z",lastSeenAt:"2026-12-10T00:00:00Z",revokedAt:null};
function fixture(o:{allowed?:boolean;count?:number;existing?:any}={}){
 const queries:string[]=[],values:unknown[][]=[];
 const tx:TenantTransaction={$queryRaw:async<T>(parts:TemplateStringsArray,...params:unknown[]):Promise<T>=>{
  const sql=parts.join("?");queries.push(sql);values.push(params);
  if(sql.includes("set_config")||sql.includes("pg_advisory_xact_lock"))return [] as T;
  if(sql.includes('FROM public."Membership"'))return [{id:principal.membershipId}] as T;
  if(sql.includes('FROM public."MembershipRole"'))return [{grantedCount:o.allowed===false?0:1}] as T;
  if(sql.includes('FROM public."Device"')&&sql.includes('"deviceKey"'))return (o.existing?[o.existing]:[]) as T;
  if(sql.includes('FROM public."Device"')&&sql.includes('"id"')&&sql.includes('"membershipId" = ?'))return (o.existing?.membershipId===principal.membershipId?[o.existing]:[]) as T;
  if(sql.includes('FROM public."Device"')&&sql.includes('"id"'))return (o.existing?[o.existing]:[]) as T;
  if(sql.includes('COUNT(*)::int AS count FROM public."Device"'))return [{count:o.count??0}] as T;
  if(sql.includes('FROM public."Device"'))return [device] as T;
  if(sql.includes('UPDATE public."Device" SET "lastSeenAt"'))return [device] as T;
  if(sql.includes('UPDATE public."Device" SET "revokedAt"'))return [{...device,revokedAt:"2026-12-10T01:00:00Z"}] as T;
  if(sql.includes('INSERT INTO public."Device"'))return [device] as T;
  if(sql.includes('INSERT INTO public."AuditEvent"'))return [] as T;
  throw new Error("Unexpected SQL: "+sql);
 }};
 const db:TenantDatabase={$transaction:async<T>(cb:(t:TenantTransaction)=>Promise<T>)=>cb(tx)};
 const auth={async authenticate(){return principal;}};
 return {handlers:createSyncDeviceHandlers(auth,db),queries,values};
}
function req(method:string,url="https://school.example.test/api/school/sync/devices",body?:unknown,origin="https://school.example.test"){
 return new Request(url,{method,headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",...(method==="POST"||method==="DELETE"?{Origin:origin}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
const body={deviceKey:"50000000-0000-4000-8000-000000000001",platform:"WEB"};
test("new device registration is tenant-bound and audited",async()=>{
 const f=fixture(),r=await f.handlers.register(req("POST",undefined,body));assert.equal(r.status,201);
 const i=f.queries.findIndex(x=>x.includes('INSERT INTO public."Device"'));assert.ok(f.values[i].includes(principal.organizationId));assert.ok(f.values[i].includes(principal.membershipId));
 assert.ok(f.queries.some(x=>x.includes('INSERT INTO public."AuditEvent"')));assert.ok(f.queries.some(x=>x.includes("FOR UPDATE")));
 const locks=f.queries.filter(x=>x.includes("pg_advisory_xact_lock"));assert.equal(locks.length,2);
 for(const lock of locks){assert.match(lock,/SELECT 1 AS "locked" FROM \(/);assert.doesNotMatch(lock,/^\s*SELECT pg_advisory_xact_lock/);}
 assert.ok(f.values[f.queries.indexOf(locks[0])].includes(principal.membershipId));
 assert.ok(f.values[f.queries.indexOf(locks[1])].includes(body.deviceKey));
});
test("same device registration is idempotent and refreshes lastSeenAt without duplicate audit",async()=>{
 const f=fixture({existing:{...device,membershipId:principal.membershipId}}),r=await f.handlers.register(req("POST",undefined,body));assert.equal(r.status,200);
 assert.ok(f.queries.some(x=>x.includes('UPDATE public."Device" SET "lastSeenAt"')));assert.equal(f.queries.some(x=>x.includes('INSERT INTO public."AuditEvent"')),false);
});
test("foreign or revoked device keys are rejected",async()=>{
 assert.equal((await fixture({existing:{...device,membershipId:"40000000-0000-4000-8000-000000000002"}}).handlers.register(req("POST",undefined,body))).status,409);
 assert.equal((await fixture({existing:{...device,membershipId:principal.membershipId,revokedAt:"2026-12-10T01:00:00Z"}}).handlers.register(req("POST",undefined,body))).status,409);
});
test("active device cap blocks registration",async()=>{
 const f=fixture({count:10}),r=await f.handlers.register(req("POST",undefined,body));assert.equal(r.status,429);assert.equal(f.queries.some(x=>x.includes('INSERT INTO public."Device"')),false);
});
test("invalid input, cross-origin writes and missing permissions are rejected",async()=>{
 const f=fixture();assert.equal((await f.handlers.register(req("POST",undefined,{deviceKey:"bad",platform:"WEB"}))).status,400);
 assert.equal((await f.handlers.register(req("POST",undefined,body,"https://evil.example"))).status,403);
 const denied=fixture({allowed:false});assert.equal((await denied.handlers.register(req("POST",undefined,body))).status,403);
});
test("device list remains membership-scoped",async()=>{
 const f=fixture(),r=await f.handlers.list(req("GET"));assert.equal(r.status,200);
 const q=f.queries.find(x=>x.includes('FROM public."Device"'));assert.match(q??"",/"organizationId" = \?/);assert.match(q??"",/"membershipId" = \?/);
});
test("repeated revocation is idempotent and does not create another audit",async()=>{
 const revoked=fixture({existing:{...device,membershipId:principal.membershipId,revokedAt:"2026-12-10T01:00:00Z"}}),url="https://school.example.test/api/school/sync/devices/70000000-0000-4000-8000-000000000001";
 const response=await revoked.handlers.revoke(req("DELETE",url));assert.equal(response.status,200);assert.deepEqual(await response.json(),{revoked:true,alreadyRevoked:true});
 assert.equal(revoked.queries.some(x=>x.includes('INSERT INTO public."AuditEvent"')),false);
});
test("revocation is membership-scoped, same-origin and audited",async()=>{
 const own=fixture({existing:{...device,membershipId:principal.membershipId}}),url="https://school.example.test/api/school/sync/devices/70000000-0000-4000-8000-000000000001";
 assert.equal((await own.handlers.revoke(req("DELETE",url))).status,200);assert.ok(own.queries.some(x=>x.includes('UPDATE public."Device" SET "revokedAt"')));assert.ok(own.queries.some(x=>x.includes('INSERT INTO public."AuditEvent"')));
 const foreign=fixture({existing:{...device,membershipId:"40000000-0000-4000-8000-000000000002"}});assert.equal((await foreign.handlers.revoke(req("DELETE",url))).status,404);
 assert.equal((await fixture().handlers.revoke(req("DELETE",url,undefined,"https://evil.example"))).status,403);
});
