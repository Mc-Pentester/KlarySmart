import assert from "node:assert/strict";
import {test} from "node:test";
import {createGuardianRegistryHandlers} from "../src/school/guardians.js";
import type {AuthPrincipal} from "../src/auth/service.js";
import type {TenantDatabase,TenantTransaction} from "../src/auth/tenant-context.js";
const principal:AuthPrincipal={userId:"30000000-0000-4000-8000-000000000001",organizationId:"10000000-0000-4000-8000-000000000001",membershipId:"40000000-0000-4000-8000-000000000001",sessionId:"90000000-0000-4000-8000-000000000001"};
const guardianId="50000000-0000-4000-8000-000000000001",studentId="20000000-0000-4000-8000-000000000001";
const cookie="__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN",origin="https://school.example.test";
function fixture(granted=1,studentExists=true,duplicate=false,availableStudents=[studentId]){
 const queries:string[]=[];const values:unknown[][]=[];
 const tx:TenantTransaction={$queryRaw:async<T>(strings:TemplateStringsArray,...params:unknown[]):Promise<T>=>{
  const q=strings.join("?");queries.push(q);values.push(params);
  if(q.includes("set_config"))return [] as T;
  if(q.includes('FROM public."Membership"')&&q.includes('m."id"'))return [{id:principal.membershipId}] as T;
  if(q.includes('FROM public."MembershipRole"'))return [{grantedCount:granted}] as T;
  if(q.includes('FROM public."Guardian"')&&q.includes('count(*)'))return [{count:1}] as T;
  if(q.includes('FROM public."Guardian"')&&q.includes('GROUP BY g."id"'))return [{id:guardianId,firstName:"Marie",lastName:"Pierre",phone:null,email:null,addressLine1:null,addressLine2:null,city:null,region:null,postalCode:null,countryCode:null,occupation:null,preferredLanguage:null,syncVersion:1,studentCount:0,students:[]}] as T;
  if(q.includes('SELECT "id","syncVersion" FROM public."Guardian"'))return [{id:guardianId,syncVersion:1}] as T;
  if(q.includes('SELECT "id" FROM public."Guardian"'))return [{id:guardianId}] as T;
  if(q.includes('SELECT "id" FROM public."Student"'))return (studentExists?availableStudents.map(id=>({id})):[]) as T;
  if(q.includes('FROM public."StudentGuardian" link')&&q.includes('INNER JOIN public."Student"'))return [{syncVersion:2}] as T;
  if(q.includes('DELETE FROM public."StudentGuardian"'))return [{studentId,guardianId}] as T;
  if(q.includes('SELECT "guardianId" FROM public."StudentGuardian"'))return (duplicate?[{guardianId}]:[]) as T;
  if(q.includes('INSERT INTO public."StudentGuardian"'))return (duplicate?[]:[{guardianId,syncVersion:1}]) as T;
  if(q.includes('UPDATE public."Guardian"'))return [{id:guardianId,syncVersion:2}] as T;
  if(q.includes('INSERT INTO public."Guardian"')||q.includes('INSERT INTO public."AuditEvent"')||q.includes('INSERT INTO public."SyncOperation"')||q.includes('INSERT INTO public."SyncChange"')||q.includes('SELECT pg_advisory_xact_lock')||q.includes('UPDATE public."StudentGuardian"'))return [] as T;
  throw new Error("Unexpected SQL: "+q);
 }};
 const db:TenantDatabase={$transaction:async<T>(cb:(tx:TenantTransaction)=>Promise<T>)=>cb(tx)};
 return {handlers:createGuardianRegistryHandlers({authenticate:async()=>principal},db),queries,values};
}
function req(method:string,path:string,payload?:unknown,requestOrigin=origin){return new Request(origin+path,{method,headers:{Cookie:cookie,Origin:requestOrigin,...(payload===undefined?{}:{"Content-Type":"application/json"})},...(payload===undefined?{}:{body:JSON.stringify(payload)})});}
test("registry listing is tenant-scoped and searches profile fields",async()=>{const f=fixture();const r=await f.handlers.list(req("GET","/api/school/guardians?search=Marie"));assert.equal(r.status,200);assert.equal((await r.json() as {guardians:Array<{id:string}>}).guardians[0].id,guardianId);assert.ok(f.queries.some(q=>q.includes('g."organizationId"=?::uuid')&&q.includes('ILIKE')));});
test("registry creation initializes the guardian aggregate version and writes an audit event",async()=>{const f=fixture();const r=await f.handlers.create(req("POST","/api/school/guardians",{firstName:"Marie",lastName:"Pierre"}));assert.equal(r.status,201);const body=await r.json() as {guardian:{syncVersion:number}};assert.equal(body.guardian.syncVersion,1);assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."Guardian"')));assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."AuditEvent"')));});
test("invalid profile and cross-origin mutations are rejected before writes",async()=>{const f=fixture();const bad=await f.handlers.create(req("POST","/api/school/guardians",{firstName:"",lastName:"Pierre"}));assert.equal(bad.status,400);const csrf=await f.handlers.create(req("POST","/api/school/guardians",{firstName:"Marie",lastName:"Pierre"},"https://evil.example"));assert.equal(csrf.status,403);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."Guardian"')),false);});
test("registry mutations require guardian permissions",async()=>{const f=fixture(0);const r=await f.handlers.create(req("POST","/api/school/guardians",{firstName:"Marie",lastName:"Pierre"}));assert.equal(r.status,403);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."Guardian"')),false);});
test("attaching a guardian requires a real student in the same tenant and is audited",async()=>{const f=fixture();const r=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Mother",isLegalGuardian:true,canPickup:true}));assert.equal(r.status,201);assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."StudentGuardian"')));assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."AuditEvent"')));});
test("attaching a guardian never creates a parent portal link",async()=>{const f=fixture();const r=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Parent"}));assert.equal(r.status,201);assert.equal(f.queries.some(q=>q.includes("ParentPortalLink")),false);});
test("duplicate guardian-student link returns conflict without changing the primary link",async()=>{const f=fixture(1,true,true);const r=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Parent",isPrimary:true}));assert.equal(r.status,409);assert.equal(f.queries.some(q=>q.includes('UPDATE public."StudentGuardian" SET "isPrimary"=false')),false);});
test("student outside tenant cannot be attached",async()=>{const f=fixture(1,false);const r=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Parent"}));assert.equal(r.status,404);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."StudentGuardian"')),false);});

const siblingStudentId="20000000-0000-4000-8000-000000000002";
test("one central guardian can be attached to two siblings without duplicating the guardian profile",async()=>{
 const f=fixture(1,true,false,[studentId,siblingStudentId]);
 const first=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Parent"}));
 const second=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId:siblingStudentId,relationship:"Parent"}));
 assert.equal(first.status,201);
 assert.equal(second.status,201);
 const inserts=f.queries.map((q,i)=>({q,i})).filter(x=>x.q.includes('INSERT INTO public."StudentGuardian"'));
 assert.equal(inserts.length,2);
 assert.ok(f.values[inserts[0].i].includes(studentId));
 assert.ok(f.values[inserts[1].i].includes(siblingStudentId));
 assert.ok(f.values[inserts[0].i].includes(guardianId));
 assert.ok(f.values[inserts[1].i].includes(guardianId));
 assert.equal(f.queries.filter(q=>q.includes('INSERT INTO public."Guardian"')).length,0);
});

test("central registry attachment preserves a chosen emergency contact priority",async()=>{
 const f=fixture();
 const response=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Guardian",isEmergencyContact:true,emergencyPriority:4}));
 assert.equal(response.status,201);
 const insert=f.queries.findIndex(q=>q.includes('INSERT INTO public."StudentGuardian"'));
 assert.ok(insert>=0);
 assert.ok(f.values[insert].includes(4));
});
test("central registry rejects an emergency contact without a valid priority",async()=>{
 const f=fixture();
 const response=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Guardian",isEmergencyContact:true,emergencyPriority:21}));
 assert.equal(response.status,400);
 assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."StudentGuardian"')),false);
});

test("registry pagination returns requested page, bounded limit and matching total",async()=>{
 const f=fixture();
 const response=await f.handlers.list(req("GET","/api/school/guardians?search=Marie&page=2&limit=10"));
 assert.equal(response.status,200);
 const body=await response.json() as {guardians:Array<{id:string}>;total:number;page:number;limit:number};
 assert.equal(body.page,2);
 assert.equal(body.limit,10);
 assert.equal(body.total,1);
 assert.equal(body.guardians.length,1);
 const pageQuery=f.queries.findIndex(q=>q.includes('GROUP BY g."id"'));
 assert.ok(pageQuery>=0);
 assert.deepEqual(f.values[pageQuery].slice(-2),[10,10]);
});

test("guardian profile updates increment the aggregate version atomically",async()=>{const f=fixture();const response=await f.handlers.update(req("PATCH","/api/school/guardians/"+guardianId,{phone:"+50937000000"}));assert.equal(response.status,200);const body=await response.json() as {syncVersion:number};assert.equal(body.syncVersion,2);assert.ok(f.queries.some(q=>q.includes('"syncVersion"="syncVersion"+1')&&q.includes('UPDATE public."Guardian"')));});

test("promoting a new primary guardian versions the displaced relationship",async()=>{const f=fixture();const response=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Parent",isPrimary:true}));assert.equal(response.status,201);assert.ok(f.queries.some(q=>q.includes('UPDATE public."StudentGuardian" SET "isPrimary"=false,"syncVersion"="syncVersion"+1,"updatedAt"=now()')));});

test("guardian creation and profile changes write PII-free journal entries atomically",async()=>{
 const f=fixture();
 await f.handlers.create(req("POST","/api/school/guardians",{firstName:"Marie",lastName:"Pierre",phone:"+50937000000"}));
 await f.handlers.update(req("PATCH","/api/school/guardians/"+guardianId,{phone:"+50937000001"}));
 const changeIndexes=f.queries.map((query,index)=>({query,index})).filter(item=>item.query.includes('INSERT INTO public."SyncChange"'));
 assert.equal(changeIndexes.length,2);
 assert.ok(f.queries.filter(q=>q.includes('INSERT INTO public."SyncOperation"')).length>=2);
 assert.ok(changeIndexes.every(item=>item.query.includes('"entityType"')));
 assert.ok(changeIndexes.every(item=>!JSON.stringify(f.values[item.index]).includes("phone")));
});
test("guardian attachment journals both the profile reference and student relationship",async()=>{
 const f=fixture();
 const response=await f.handlers.attach(req("POST","/api/school/guardians/"+guardianId+"/students",{studentId,relationship:"Parent",isPrimary:true}));
 assert.equal(response.status,201);
 const changes=f.queries.filter(q=>q.includes('INSERT INTO public."SyncChange"'));
 assert.equal(changes.length,2);
 assert.ok(f.values.some(v=>v.includes("guardian")));
 assert.ok(f.values.some(v=>v.includes("student_guardian")));
});


test("detaching a guardian creates a versioned PII-free relationship tombstone",async()=>{
 const f=fixture();
 const response=await f.handlers.detach(req("DELETE","/api/school/guardians/"+guardianId+"/students/"+studentId));
 assert.equal(response.status,200);
 const body=await response.json() as {unlinked:boolean;tombstoneVersion:number};
 assert.equal(body.unlinked,true);
 assert.equal(body.tombstoneVersion,3);
 const journal=f.queries.findIndex(q=>q.includes('INSERT INTO public."SyncChange"'));
 assert.ok(journal>=0);
 const metadata=JSON.stringify(f.values[journal]);
 assert.match(metadata,/deleted/);
 assert.match(metadata,/student_guardian/);
 assert.equal(metadata.includes("phone"),false);
 assert.ok(f.queries.some(q=>q.includes('DELETE FROM public."StudentGuardian"')));
 assert.ok(f.queries.some(q=>q.includes("'guardian.student_unlinked'")));
});

test("detaching a guardian rejects cross-origin requests before deleting the relationship",async()=>{
 const f=fixture();
 const response=await f.handlers.detach(req("DELETE","/api/school/guardians/"+guardianId+"/students/"+studentId,undefined,"https://attacker.example"));
 assert.equal(response.status,403);
 assert.equal(f.queries.some(q=>q.includes('DELETE FROM public."StudentGuardian"')),false);
});
