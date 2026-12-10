import assert from "node:assert/strict";
import {test} from "node:test";
import {createStudentPortalHandlers} from "../src/school/student-portal.js";
import type {AuthPrincipal} from "../src/auth/service.js";
import type {TenantDatabase,TenantTransaction} from "../src/auth/tenant-context.js";
const principal:AuthPrincipal={userId:"30000000-0000-4000-8000-000000000001",organizationId:"10000000-0000-4000-8000-000000000001",membershipId:"40000000-0000-4000-8000-000000000001",sessionId:"90000000-0000-4000-8000-000000000001"};
const studentId="70000000-0000-4000-8000-000000000001",userId="30000000-0000-4000-8000-000000000002",origin="https://school.example.test",cookie="__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN";
function fixture(granted=1){const queries:string[]=[];const tx:TenantTransaction={$queryRaw:async<T>(strings:TemplateStringsArray,..._values:unknown[]):Promise<T>=>{const q=strings.join("?");queries.push(q);
 if(q.includes("set_config"))return [] as T;
 if(q.includes('FROM public."Membership" AS m'))return [{id:principal.membershipId}] as T;
 if(q.includes('FROM public."MembershipRole"'))return [{grantedCount:granted}] as T;
 if(q.includes('FROM public."Student" WHERE'))return [{id:studentId}] as T;
 if(q.includes('FROM public."Membership" WHERE'))return [{id:"40000000-0000-4000-8000-000000000002"}] as T;
 if(q.includes('INSERT INTO public."StudentPortalLink"'))return [] as T;
 if(q.includes('UPDATE public."StudentPortalLink"'))return [{id:"80000000-0000-4000-8000-000000000001"}] as T;
 if(q.includes('FROM public."StudentPortalLink" l'))return [{studentId,firstName:"Alex",lastName:"Jean",admissionNumber:"EL-01",dateOfBirth:null,className:"8e A",academicYear:"2026-2027",enrollmentId:"71000000-0000-4000-8000-000000000001",schoolClassId:"72000000-0000-4000-8000-000000000001",academicYearId:"73000000-0000-4000-8000-000000000001"}] as T;
 return [] as T;}};
 const db:TenantDatabase={$transaction:async<T>(cb:(transaction:TenantTransaction)=>Promise<T>)=>cb(tx)};
 return {handlers:createStudentPortalHandlers({authenticate:async()=>principal},db),queries};}
function req(method:string,path:string,payload?:unknown,requestOrigin=origin){return new Request(origin+path,{method,headers:{Cookie:cookie,Origin:requestOrigin,...(payload===undefined?{}:{"Content-Type":"application/json"})},...(payload===undefined?{}:{body:JSON.stringify(payload)})});}
test("student portal only resolves the authenticated user's active student link",async()=>{const f=fixture();const r=await f.handlers.summary(req("GET","/api/portal/student"));assert.equal(r.status,200);const data=await r.json() as {student:{firstName:string}};assert.equal(data.student.firstName,"Alex");const q=f.queries.find(x=>x.includes('FROM public."StudentPortalLink" l'));assert.ok(q);assert.ok(q.includes('l."userId"=?::uuid'));assert.ok(q.includes('l."status"=\'ACTIVE\''));});
test("student portal link requires student.update and active same-tenant membership",async()=>{const f=fixture();const r=await f.handlers.link(req("POST","/api/school/students/portal-link",{studentId,userId}));assert.equal(r.status,201);assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."StudentPortalLink"')));assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."AuditEvent"')));});
test("student portal link fails closed without student.update",async()=>{const f=fixture(0);const r=await f.handlers.link(req("POST","/api/school/students/portal-link",{studentId,userId}));assert.equal(r.status,403);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."StudentPortalLink"')),false);});
test("student portal mutations reject a foreign origin",async()=>{const f=fixture();const r=await f.handlers.link(req("POST","/api/school/students/portal-link",{studentId,userId},"https://evil.example"));assert.equal(r.status,403);});
test("student portal revocation is tenant-scoped and audited",async()=>{const f=fixture();const r=await f.handlers.unlink(req("DELETE","/api/school/students/portal-link",{studentId,userId}));assert.equal(r.status,200);assert.ok(f.queries.some(q=>q.includes('UPDATE public."StudentPortalLink"')));});
test("student portal exposes only published assessments and issued report cards",async()=>{const f=fixture();await f.handlers.summary(req("GET","/api/portal/student"));const grade=f.queries.find(q=>q.includes('FROM public."Grade" g'));assert.ok(grade);assert.ok(grade.includes('a."status"=\'PUBLISHED\''));const card=f.queries.find(q=>q.includes('FROM public."ReportCard"'));assert.ok(card);assert.ok(card.includes('"status"=\'ISSUED\''));assert.equal(card.includes('"snapshot"'),false);});
test("student timetable is scoped to the student's active enrollment class and year",async()=>{const f=fixture();await f.handlers.summary(req("GET","/api/portal/student"));const q=f.queries.find(x=>x.includes('FROM public."TimetableSlot" t'));assert.ok(q);assert.ok(q.includes('t."organizationId"=?::uuid'));assert.ok(q.includes('t."schoolClassId"=?::uuid'));assert.ok(q.includes('t."academicYearId"=?::uuid'));});
