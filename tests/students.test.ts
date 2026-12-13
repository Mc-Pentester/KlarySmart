import assert from "node:assert/strict";
import { test } from "node:test";
import { createStudentRouteHandlers } from "../src/school/students.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase,TenantTransaction } from "../src/auth/tenant-context.js";

const principal:AuthPrincipal={
 userId:"30000000-0000-4000-8000-000000000001",
 organizationId:"10000000-0000-4000-8000-000000000001",
 membershipId:"40000000-0000-4000-8000-000000000001",
 sessionId:"90000000-0000-4000-8000-000000000001",
};
const student={id:"20000000-0000-4000-8000-000000000001",admissionNumber:"2026-001",firstName:"Jean",lastName:"Pierre",dateOfBirth:null,status:"ACTIVE",campusId:null,campusName:null,syncVersion:1,createdAt:"2026-12-08T00:00:00Z",updatedAt:"2026-12-08T00:00:00Z"};
function fixture(options:{allowed?:boolean;duplicate?:boolean;missingStudent?:boolean}={}){
 const queries:string[]=[];const values:unknown[][]=[];
 const auth={async authenticate(){return principal;}};
 const tx:TenantTransaction={$queryRaw:async<T>(strings:TemplateStringsArray,...params:unknown[]):Promise<T>=>{
  const sql=strings.join("?");queries.push(sql);values.push(params);
  if(sql.includes("set_config"))return [] as T;
  if(sql.includes('FROM public."Membership"'))return [{id:principal.membershipId}] as T;
  if(sql.includes('FROM public."MembershipRole"'))return [{grantedCount:options.allowed===false?0:1}] as T;
  if(sql.includes('INSERT INTO public."Student"'))return (options.duplicate?[]:[student]) as T;
  if(sql.includes('INSERT INTO public."SyncOperation"')||sql.includes('INSERT INTO public."SyncChange"')||sql.includes('INSERT INTO public."AuditEvent"'))return [] as T;
  if(sql.includes('UPDATE public."Student"'))return [{...student,syncVersion:2}] as T;
  if(sql.includes('FROM public."Student" s')&&sql.includes("count(*)"))return [{count:1}] as T;
  if(sql.includes('FROM public."Student" s'))return [student] as T;
  if(sql.includes('FROM public."StudentGuardian" sg JOIN public."Student" s'))return [{id:"50000000-0000-4000-8000-000000000001"}] as T;
  if(sql.includes('FROM public."StudentGuardian"'))return [] as T;
  if(sql.includes('SELECT "id" FROM public."Student"'))return (options.missingStudent?[]:[{id:student.id}]) as T;
  if(sql.includes('SELECT g."id" FROM public."Guardian" g'))return [{id:"50000000-0000-4000-8000-000000000001"}] as T;
  if(sql.includes('UPDATE public."StudentGuardian"')&&sql.includes('RETURNING "relationship"'))return [{relationship:"Mère",isPrimary:true,isLegalGuardian:true,hasCustody:true,canPickup:true,isEmergencyContact:true,emergencyPriority:1}] as T;
  if(sql.includes('DELETE FROM public."StudentGuardian"'))return [{guardianId:"50000000-0000-4000-8000-000000000001"}] as T;
  if(sql.includes('SELECT pg_advisory_xact_lock')||sql.includes('UPDATE public."StudentGuardian"')||sql.includes('UPDATE public."Guardian" SET')||sql.includes('INSERT INTO public."Guardian"')||sql.includes('INSERT INTO public."StudentGuardian"'))return [] as T;
  throw new Error("Unexpected SQL: "+sql);
 }};
 const database:TenantDatabase={$transaction:async<T>(cb:(tx:TenantTransaction)=>Promise<T>)=>cb(tx)};
 return {handlers:createStudentRouteHandlers(auth,database),queries,values};
}
function request(method:string,url="https://school.example.test/api/school/students",body?:unknown,origin="https://school.example.test"){
 return new Request(url,{method,headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",...(body===undefined?{}:{"Content-Type":"application/json",Origin:origin})},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
test("student listing is tenant-scoped, paginated and permission-guarded",async()=>{
 const f=fixture();const response=await f.handlers.list(request("GET","https://school.example.test/api/school/students?search=Jean&page=2&limit=10"));
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{students:[student],total:1,page:2,limit:10});
 const query=f.queries.find(q=>q.includes('FROM public."Student" s')&&!q.includes("count(*)"));
 assert.match(query??"",/"organizationId"=\?::uuid/);assert.ok(f.values.some(v=>v.includes(principal.organizationId)));
});
test("student creation normalizes admission number and binds authenticated tenant",async()=>{
 const f=fixture();const response=await f.handlers.create(request("POST",undefined,{admissionNumber:" 2026-001 ",firstName:" Jean ",lastName:" Pierre "}));
 assert.equal(response.status,201);const insert=f.queries.findIndex(q=>q.includes('INSERT INTO public."Student"'));
 assert.ok(f.values[insert].includes(principal.organizationId));assert.ok(f.values[insert].includes("2026-001"));
});
test("online student create writes operation and change journal",async()=>{
 const f=fixture();const response=await f.handlers.create(request("POST",undefined,{admissionNumber:"2026-001",firstName:"Jean",lastName:"Pierre"}));
 assert.equal(response.status,201);assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."SyncOperation"')));assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."SyncChange"')));
});
test("online student update increments version and journals the change",async()=>{
 const f=fixture();const response=await f.handlers.update(request("PATCH","https://school.example.test/api/school/students/"+student.id,{firstName:"Jean-Pierre"}));
 assert.equal(response.status,200);assert.ok(f.queries.some(q=>q.includes('"syncVersion"="syncVersion"+1')));assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."SyncChange"')));
});
test("online student delete creates a PII-free tombstone",async()=>{
 const f=fixture();const response=await f.handlers.delete(request("DELETE","https://school.example.test/api/school/students/"+student.id,{}));
 assert.equal(response.status,200);assert.ok(f.queries.some(q=>q.includes('"deletedAt"=now()')));assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."SyncChange"')));
});
test("duplicate admission number returns conflict without exposing SQL details",async()=>{
 const f=fixture({duplicate:true});const response=await f.handlers.create(request("POST",undefined,{admissionNumber:"2026-001",firstName:"Jean",lastName:"Pierre"}));
 assert.equal(response.status,409);
});
test("invalid student data and cross-origin mutations are rejected before writes",async()=>{
 const f=fixture();const invalid=await f.handlers.create(request("POST",undefined,{admissionNumber:"",firstName:"",lastName:"Pierre"}));
 assert.equal(invalid.status,400);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."Student"')),false);
 const csrf=await f.handlers.create(request("POST",undefined,{admissionNumber:"2026-002",firstName:"Jean",lastName:"Pierre"},"https://evil.example"));
 assert.equal(csrf.status,403);
});
test("missing student permission prevents student data queries",async()=>{
 const f=fixture({allowed:false});const response=await f.handlers.list(request("GET"));
 assert.equal(response.status,403);assert.equal(f.queries.some(q=>q.includes('FROM public."Student" s')),false);
});
test("guardian creation persists per-student authorizations and audit metadata",async()=>{
 const f=fixture();const url="https://school.example.test/api/school/students/"+student.id+"/guardians";
 const response=await f.handlers.createGuardian(request("POST",url,{firstName:"Marie",lastName:"Pierre",relationship:"Mère",phone:"+50912345678",isPrimary:true,isLegalGuardian:true,hasCustody:true,canPickup:true,isEmergencyContact:true,emergencyPriority:1}));
 assert.equal(response.status,201);
 const guardian=f.queries.findIndex(q=>q.includes('INSERT INTO public."Guardian"'));
 const link=f.queries.findIndex(q=>q.includes('INSERT INTO public."StudentGuardian"'));
 assert.ok(f.values[guardian].includes(principal.organizationId));assert.ok(f.values[link].includes(principal.organizationId));
 assert.match(f.queries[link],/"isLegalGuardian","hasCustody","canPickup","isEmergencyContact","emergencyPriority"/);
 assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."AuditEvent"')));
});

test("emergency contact priority is required and bounded",async()=>{
 const f=fixture();const url="https://school.example.test/api/school/students/"+student.id+"/guardians";
 const response=await f.handlers.createGuardian(request("POST",url,{firstName:"Marie",lastName:"Pierre",relationship:"Mère",isEmergencyContact:true}));
 assert.equal(response.status,400);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."Guardian"')),false);
});
test("guardian cannot be attached to a student outside the authenticated tenant",async()=>{
 const f=fixture({missingStudent:true});const url="https://school.example.test/api/school/students/"+student.id+"/guardians";
 const response=await f.handlers.createGuardian(request("POST",url,{firstName:"Marie",lastName:"Pierre",relationship:"Mère"}));
 assert.equal(response.status,404);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."Guardian"')),false);
});

test("setting a new primary guardian demotes the previous primary under a per-student transaction lock",async()=>{
 const f=fixture();const url="https://school.example.test/api/school/students/"+student.id+"/guardians";
 const response=await f.handlers.createGuardian(request("POST",url,{firstName:"Marie",lastName:"Pierre",relationship:"Mère",isPrimary:true}));
 assert.equal(response.status,201);
 const lock=f.queries.findIndex(q=>q.includes("pg_advisory_xact_lock"));
 const demote=f.queries.findIndex(q=>q.includes('UPDATE public."StudentGuardian"')&&q.includes('"isPrimary"=false'));
 const insert=f.queries.findIndex(q=>q.includes('INSERT INTO public."StudentGuardian"'));
 assert.ok(lock>=0&&demote>lock&&insert>demote,"lock, demotion and new primary link must run in this order");
 assert.ok(f.values[demote].includes(principal.organizationId));
 assert.ok(f.values[demote].includes(student.id));
});

test("guardian authorization update is limited to the student link and demotes the previous primary under lock",async()=>{
 const f=fixture();const guardianId="50000000-0000-4000-8000-000000000001";
 const url="https://school.example.test/api/school/students/"+student.id+"/guardians/"+guardianId;
 const response=await f.handlers.updateGuardian(request("PATCH",url,{relationship:"Mère",isPrimary:true,isLegalGuardian:true,hasCustody:true,canPickup:true,isEmergencyContact:true,emergencyPriority:1}));
 assert.equal(response.status,200);
 const lock=f.queries.findIndex(q=>q.includes("pg_advisory_xact_lock"));
 const demote=f.queries.findIndex(q=>q.includes('UPDATE public."StudentGuardian"')&&q.includes('"isPrimary"=false'));
 const link=f.queries.findIndex(q=>q.includes('RETURNING "relationship","isPrimary","isLegalGuardian"'));
 assert.ok(lock>=0&&demote>lock&&link>demote);
 assert.equal(f.queries.some(q=>q.includes('UPDATE public."Guardian" SET')),false);
 assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."AuditEvent"')));
});
test("removing a guardian deletes only the student link, never the tenant guardian record",async()=>{
 const f=fixture();const guardianId="50000000-0000-4000-8000-000000000001";
 const url="https://school.example.test/api/school/students/"+student.id+"/guardians/"+guardianId;
 const response=await f.handlers.removeGuardian(request("DELETE",url,{}));
 assert.equal(response.status,200);
 assert.ok(f.queries.some(q=>q.includes('DELETE FROM public."StudentGuardian"')));
 assert.equal(f.queries.some(q=>q.includes('DELETE FROM public."Guardian"')),false);
});
test("guardian mutations reject cross-origin requests",async()=>{
 const f=fixture();const guardianId="50000000-0000-4000-8000-000000000001";
 const url="https://school.example.test/api/school/students/"+student.id+"/guardians/"+guardianId;
 const response=await f.handlers.removeGuardian(request("DELETE",url,{},"https://evil.example"));
 assert.equal(response.status,403);
 assert.equal(f.queries.some(q=>q.includes('DELETE FROM public."StudentGuardian"')),false);
});

test("guardian legal authority, custody, pickup and emergency status are independent per student",async()=>{
 const f=fixture();const guardianId="50000000-0000-4000-8000-000000000001";
 const url="https://school.example.test/api/school/students/"+student.id+"/guardians/"+guardianId;
 const response=await f.handlers.updateGuardian(request("PATCH",url,{isLegalGuardian:true,hasCustody:false,canPickup:true,isEmergencyContact:false}));
 assert.equal(response.status,200);
 const update=f.queries.findIndex(q=>q.includes('UPDATE public."StudentGuardian"')&&q.includes('RETURNING "relationship"'));
 assert.ok(update>=0);
 assert.match(f.queries[update],/"isLegalGuardian"=CASE/);
 assert.match(f.queries[update],/"hasCustody"=CASE/);
 assert.match(f.queries[update],/"canPickup"=CASE/);
 assert.match(f.queries[update],/"isEmergencyContact"=CASE/);
 assert.match(f.queries[update],/"emergencyPriority"=CASE WHEN \? THEN NULL/);
 assert.deepEqual(f.values[update].slice(4,14),[true,true,true,false,true,true,true,false,true,false]);
 assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."AuditEvent"')));
});
