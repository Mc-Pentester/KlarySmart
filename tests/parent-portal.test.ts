import assert from "node:assert/strict";
import { test } from "node:test";
import { createParentPortalHandlers } from "../src/school/parent-portal.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";
const principal:AuthPrincipal={userId:"30000000-0000-4000-8000-000000000001",organizationId:"10000000-0000-4000-8000-000000000001",membershipId:"40000000-0000-4000-8000-000000000001",sessionId:"90000000-0000-4000-8000-000000000001"};
const guardianId="50000000-0000-4000-8000-000000000001", parentId="30000000-0000-4000-8000-000000000002";
const cookie="__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN", origin="https://school.example.test";
function fixture(granted=1, options:{guardianExists?:boolean;membershipExists?:boolean;activeLink?:boolean;studentGuardian?:boolean;studentDeleted?:boolean}={}){
 const queries:string[]=[]; const values:unknown[][]=[];
 let activeLink=options.activeLink!==false;
 const tx:TenantTransaction={$queryRaw:async<T>(strings:TemplateStringsArray,...params:unknown[]):Promise<T>=>{
  const q=strings.join("?");queries.push(q);values.push(params);
  if(q.includes("set_config"))return [] as T;
  if(q.includes('FROM public."Membership"') && q.includes('m."id"'))return [{id:principal.membershipId}] as T;
  if(q.includes('FROM public."MembershipRole"'))return [{grantedCount:granted}] as T;
  if(q.includes('FROM public."Guardian"'))return (options.guardianExists===false?[]:[{id:guardianId}]) as T;
  if(q.includes('FROM public."Membership" m') && q.includes('JOIN public."User" u'))return [{userId:parentId,email:"parent@example.test",displayName:"Parent Test"}] as T;
  if(q.includes('FROM public."Membership"') && q.includes('"userId"'))return (options.membershipExists===false?[]:[{id:"40000000-0000-4000-8000-000000000002"}]) as T;
  if(q.includes('FROM public."ParentPortalLink" l') && q.includes('JOIN public."User" u'))return [{userId:parentId,email:"parent@example.test",displayName:"Parent Test",status:"ACTIVE",createdAt:"2026-12-13",revokedAt:null}] as T;
  if(q.includes('INSERT INTO public."ParentPortalLink"'))return [] as T;
  if(q.includes('UPDATE public."ParentPortalLink"')){if(q.includes("'REVOKED'"))activeLink=false;return [{id:"80000000-0000-4000-8000-000000000001"}] as T;}
  if(q.includes('FROM public."ParentPortalLink" l'))return (activeLink && options.studentGuardian!==false && options.studentDeleted!==true?[{studentId:"70000000-0000-4000-8000-000000000001",firstName:"Ana",lastName:"Jean",admissionNumber:"A-01",enrollmentId:"71000000-0000-4000-8000-000000000001",schoolClassId:"72000000-0000-4000-8000-000000000001",academicYearId:"73000000-0000-4000-8000-000000000001",className:"7e A",academicYear:"2026-2027"}]:[]) as T;
  return [] as T;
 }};
 const db:TenantDatabase={$transaction:async<T>(cb:(transaction:TenantTransaction)=>Promise<T>)=>cb(tx)};
 return {handlers:createParentPortalHandlers({authenticate:async()=>principal},db),queries,values,get activeLink(){return activeLink;}};
}
function req(method:string,path:string,payload?:unknown,requestOrigin=origin){return new Request(origin+path,{method,headers:{Cookie:cookie,Origin:requestOrigin,...(payload===undefined?{}:{"Content-Type":"application/json"})},...(payload===undefined?{}:{body:JSON.stringify(payload)})});}
test("parent portal returns only children reached through the authenticated user's active link",async()=>{const f=fixture();const r=await f.handlers.summary(req("GET","/api/portal/parent"));assert.equal(r.status,200);const data=await r.json() as {children:Array<{firstName:string}>};assert.equal(data.children[0].firstName,"Ana");assert.ok(f.queries.some(q=>q.includes('l."userId"=?::uuid')&&q.includes('l."status"=\'ACTIVE\'')));});
test("linking requires guardian.update and an active same-tenant membership",async()=>{const f=fixture();const r=await f.handlers.link(req("POST","/api/school/guardians/portal-link",{guardianId,userId:parentId}));assert.equal(r.status,201);assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."ParentPortalLink"')));assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."AuditEvent"')));});
test("linking fails closed without guardian.update",async()=>{const f=fixture(0);const r=await f.handlers.link(req("POST","/api/school/guardians/portal-link",{guardianId,userId:parentId}));assert.equal(r.status,403);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."ParentPortalLink"')),false);});
test("portal-link mutations reject a foreign origin",async()=>{const f=fixture();const r=await f.handlers.link(req("POST","/api/school/guardians/portal-link",{guardianId,userId:parentId},"https://evil.example"));assert.equal(r.status,403);});
test("revocation is explicit, tenant-scoped and audited",async()=>{const f=fixture();const r=await f.handlers.unlink(req("DELETE","/api/school/guardians/portal-link",{guardianId,userId:parentId}));assert.equal(r.status,200);assert.ok(f.queries.some(q=>q.includes('UPDATE public."ParentPortalLink"')));});

test("parent timetable is restricted to the linked child's class and active enrollment year",async()=>{const f=fixture();const r=await f.handlers.summary(req("GET","/api/portal/parent"));assert.equal(r.status,200);const q=f.queries.find(q=>q.includes('FROM public."TimetableSlot" t'));assert.ok(q);assert.ok(q.includes('t."organizationId"=?::uuid'));assert.ok(q.includes('t."schoolClassId"=?::uuid'));assert.ok(q.includes('t."academicYearId"=?::uuid'));assert.ok(q.includes('ay."status"=\'ACTIVE\''));});
test("parent invoices and receipts are limited to the linked child's enrollment",async()=>{const f=fixture();const r=await f.handlers.summary(req("GET","/api/portal/parent"));assert.equal(r.status,200);const invoice=f.queries.find(q=>q.includes('FROM public."StudentInvoice" i')&&q.includes('i."feeId"'));assert.ok(invoice);assert.ok(invoice.includes('i."enrollmentId"=?::uuid'));assert.ok(invoice.includes("i.\"status\"<>'VOID'"));const receipt=f.queries.find(q=>q.includes('FROM public."SchoolPayment" p'));assert.ok(receipt);assert.ok(receipt.includes('i."enrollmentId"=?::uuid'));});
test("parent finance totals group by currency and never combine different currencies",async()=>{const f=fixture();await f.handlers.summary(req("GET","/api/portal/parent"));const q=f.queries.find(q=>q.includes('GROUP BY i."currency"'));assert.ok(q);assert.ok(q.includes('i."enrollmentId"=?::uuid'));});
test("parent report-card query returns only issued metadata and never selects private snapshots",async()=>{const f=fixture();await f.handlers.summary(req("GET","/api/portal/parent"));const q=f.queries.find(q=>q.includes('FROM public."ReportCard"'));assert.ok(q);assert.ok(q.includes('"status"=\'ISSUED\''));assert.equal(q.includes('"snapshot"'),false);});

test("parent portal exposes only published grades for the linked child's enrollment",async()=>{const f=fixture();const r=await f.handlers.summary(req("GET","/api/portal/parent"));assert.equal(r.status,200);const q=f.queries.find(q=>q.includes('FROM public."Grade" g'));assert.ok(q);assert.ok(q.includes('g."enrollmentId"=?::uuid'));assert.ok(q.includes("PUBLISHED"));});

test("revoking a portal link removes the child's data on the very next summary request",async()=>{
 const f=fixture();
 const revoked=await f.handlers.unlink(req("DELETE","/api/school/guardians/portal-link",{guardianId,userId:parentId}));
 assert.equal(revoked.status,200);
 assert.equal(f.activeLink,false);
 const summary=await f.handlers.summary(req("GET","/api/portal/parent"));
 assert.equal(summary.status,200);
 assert.deepEqual(await summary.json(),{children:[]});
});
test("an account without an active portal link receives no children",async()=>{
 const f=fixture(1,{activeLink:false});
 const response=await f.handlers.summary(req("GET","/api/portal/parent"));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{children:[]});
 assert.ok(f.queries.some(q=>q.includes('l."userId"=?::uuid')&&q.includes('l."organizationId"=?::uuid')&&q.includes('l."status"=\'ACTIVE\'')));
});
test("a portal link without an explicit student-guardian relationship exposes no children",async()=>{
 const f=fixture(1,{studentGuardian:false});
 const response=await f.handlers.summary(req("GET","/api/portal/parent"));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{children:[]});
});
test("portal summary is non-cacheable because it contains private family data",async()=>{
 const f=fixture();
 const response=await f.handlers.summary(req("GET","/api/portal/parent"));
 assert.equal(response.headers.get("Cache-Control"),"no-store");
});
test("portal link creation rejects a guardian from another organization",async()=>{
 const f=fixture(1,{guardianExists:false});
 const response=await f.handlers.link(req("POST","/api/school/guardians/portal-link",{guardianId,userId:parentId}));
 assert.equal(response.status,404);
 assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."ParentPortalLink"')),false);
});
test("portal link creation rejects a user without an active membership in this organization",async()=>{
 const f=fixture(1,{membershipExists:false});
 const response=await f.handlers.link(req("POST","/api/school/guardians/portal-link",{guardianId,userId:parentId}));
 assert.equal(response.status,404);
 assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."ParentPortalLink"')),false);
});
test("portal summary joins and filters every family record within the authenticated organization",async()=>{
 const f=fixture();
 await f.handlers.summary(req("GET","/api/portal/parent"));
 const q=f.queries.find(q=>q.includes('FROM public."ParentPortalLink" l'));
 assert.ok(q);
 assert.ok(q.includes('l."organizationId"=?::uuid'));
 assert.ok(q.includes('l."userId"=?::uuid'));
 assert.ok(q.includes('sg."organizationId"=l."organizationId"'));
 assert.ok(q.includes('s."organizationId"=sg."organizationId"'));
 assert.ok(q.includes('sg."guardianId"=l."guardianId"'));
});

test("parent portal excludes logically deleted students in the main family query",async()=>{
 const f=fixture(1,{studentDeleted:true});
 const response=await f.handlers.summary(req("GET","/api/portal/parent"));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{children:[]});
 const q=f.queries.find(q=>q.includes('FROM public."ParentPortalLink" l'));
 assert.ok(q);
 assert.ok(q.includes('s."deletedAt" IS NULL'));
});
test("guardian administrators can list eligible accounts and portal links only for a guardian in their tenant",async()=>{
 const f=fixture(2);
 const response=await f.handlers.portalUsers(req("GET","/api/school/guardians/portal-link?guardianId="+guardianId));
 assert.equal(response.status,200);
 const data=await response.json() as {users:Array<{userId:string}>;links:Array<{status:string}>};
 assert.equal(data.users[0].userId,parentId);
 assert.equal(data.links[0].status,"ACTIVE");
 assert.ok(f.queries.some(q=>q.includes('m."organizationId"=?::uuid')&&q.includes('m."status"=\'ACTIVE\'')));
});

test("portal account directory lookup requires both guardian management and user directory permissions",async()=>{
 const f=fixture(1);
 const response=await f.handlers.portalUsers(req("GET","/api/school/guardians/portal-link?guardianId="+guardianId));
 assert.equal(response.status,403);
 assert.equal(f.queries.some(q=>q.includes('FROM public."Membership" m')&&q.includes('JOIN public."User" u')),false);
});
