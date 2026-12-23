import assert from "node:assert/strict";
import {test} from "node:test";
import {createClassRouteHandlers} from "../src/school/classes.js";
import type {AuthPrincipal} from "../src/auth/service.js";
import type {TenantDatabase,TenantTransaction} from "../src/auth/tenant-context.js";

const principal:AuthPrincipal={userId:"30000000-0000-4000-8000-000000000001",organizationId:"10000000-0000-4000-8000-000000000001",membershipId:"40000000-0000-4000-8000-000000000001",sessionId:"90000000-0000-4000-8000-000000000001"};
const classId="70000000-0000-4000-8000-000000000001";
const yearId="60000000-0000-4000-8000-000000000001";
const studentId="80000000-0000-4000-8000-000000000001";
const enrollmentId="a0000000-0000-4000-8000-000000000001";

function fixture(mode:"success"|"duplicate"|"full"="success"){
 const queries:string[]=[];const values:unknown[][]=[];
 const tx:TenantTransaction={$queryRaw:async<T>(s:TemplateStringsArray,...v:unknown[]):Promise<T>=>{
  const q=s.join("?");queries.push(q);values.push(v);
  if(q.includes("set_config"))return [] as T;
  if(q.includes('FROM public."Membership"'))return [{id:principal.membershipId}] as T;
  if(q.includes('FROM public."MembershipRole"'))return [{grantedCount:1}] as T;
  if(q.includes('FROM public."SchoolClass" cl')&&q.includes("FOR UPDATE OF cl"))return [{id:classId,academicYearId:yearId,capacity:mode==="full"?1:null}] as T;
  if(q.includes('FROM public."Student"')&&q.includes("FOR SHARE"))return [{id:studentId}] as T;
  if(q.includes('FROM public."StudentEnrollment" e')&&q.includes('count(*)::int AS "enrolledCount"'))return [{enrolledCount:mode==="full"?1:0}] as T;
  if(q.includes('INSERT INTO public."StudentEnrollment"'))return (mode==="duplicate"?[]:[{id:enrollmentId,studentId,academicYearId:yearId,schoolClassId:classId,status:"ACTIVE",syncVersion:1,deletedAt:null,enrolledAt:"2026-12-22T00:00:00.000Z",withdrawnAt:null,createdAt:"2026-12-22T00:00:00.000Z",updatedAt:"2026-12-22T00:00:00.000Z"}]) as T;
  if(q.includes('UPDATE public."StudentEnrollment"'))return [{id:enrollmentId,studentId,academicYearId:yearId,schoolClassId:classId,status:"WITHDRAWN",syncVersion:2,deletedAt:null,enrolledAt:"2026-12-22T00:00:00.000Z",withdrawnAt:"2026-12-22T00:00:00.000Z",createdAt:"2026-12-22T00:00:00.000Z",updatedAt:"2026-12-22T00:00:00.000Z"}] as T;
  return [] as T;
 },$executeRaw:async(s:TemplateStringsArray,...v:unknown[])=>{const q=s.join("?");queries.push(q);values.push(v);return 1}};
 const db:TenantDatabase={$transaction:async<T>(cb:(t:TenantTransaction)=>Promise<T>)=>cb(tx)};
 return {handlers:createClassRouteHandlers({authenticate:async()=>principal},db),queries,values};
}
function req(method:string,url:string,body?:unknown){return new Request(url,{method,headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",...(body===undefined?{}:{"Content-Type":"application/json",Origin:"https://school.example.test"})},...(body===undefined?{}:{body:JSON.stringify(body)})});}

test("student assignment creates an active enrollment in the active class year",async()=>{
 const f=fixture();const r=await f.handlers.enrollmentCreate(req("POST","https://school.example.test/api/school/enrollments",{studentId,schoolClassId:classId}));
 assert.equal(r.status,201);assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."StudentEnrollment"')&&q.includes('"syncVersion"')));
 assert.equal(f.queries.filter(q=>q.includes('INSERT INTO public."SyncOperation"')).length,1);
 const journal=f.queries.find(q=>q.includes('INSERT INTO public."SyncChange"'));
 assert.ok(journal);assert.ok(journal?.includes("'student_enrollment'"));
 const insert=f.queries.findIndex(q=>q.includes('INSERT INTO public."StudentEnrollment"'));
 assert.ok(f.values[insert].includes(principal.organizationId));assert.ok(f.values[insert].includes(yearId));
});
test("student assignment rejects a duplicate active enrollment",async()=>{
 const f=fixture("duplicate");const r=await f.handlers.enrollmentCreate(req("POST","https://school.example.test/api/school/enrollments",{studentId,schoolClassId:classId}));
 assert.equal(r.status,409);
});
test("student assignment rejects a full class",async()=>{
 const f=fixture("full");const r=await f.handlers.enrollmentCreate(req("POST","https://school.example.test/api/school/enrollments",{studentId,schoolClassId:classId}));
 assert.equal(r.status,409);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."StudentEnrollment"')),false);
});
test("student withdrawal records WITHDRAWN status and scopes the update to the tenant",async()=>{
 const f=fixture();const r=await f.handlers.enrollmentWithdraw(req("PATCH",`https://school.example.test/api/school/enrollments/${enrollmentId}`,{status:"WITHDRAWN"}));
 assert.equal(r.status,200);const update=f.queries.findIndex(q=>q.includes('UPDATE public."StudentEnrollment"'));
 assert.ok(update>=0);assert.ok(f.values[update].includes(principal.organizationId));
 assert.match(f.queries[update],/"syncVersion"="syncVersion"\+1/);
 assert.equal(f.queries.filter(q=>q.includes('INSERT INTO public."SyncOperation"')).length,1);
 assert.equal(f.queries.filter(q=>q.includes('INSERT INTO public."SyncChange"')).length,1);
});
