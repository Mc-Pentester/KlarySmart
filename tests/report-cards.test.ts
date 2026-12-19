import assert from "node:assert/strict";
import { test } from "node:test";
import { createReportCardHandlers } from "../src/school/report-cards.js";
import type { AuthPrincipal } from "../src/auth/service.js";
import type { TenantDatabase, TenantTransaction } from "../src/auth/tenant-context.js";

const principal:AuthPrincipal={userId:"30000000-0000-4000-8000-000000000001",organizationId:"10000000-0000-4000-8000-000000000001",membershipId:"40000000-0000-4000-8000-000000000001",sessionId:"90000000-0000-4000-8000-000000000001"};
const cookie="__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN";
const origin="https://school.example.test";
function fixture(permissionCount=2){
 const queries:string[]=[];
 const tx:TenantTransaction={$queryRaw:async<T>(strings:TemplateStringsArray):Promise<T>=>{const q=strings.join("?");queries.push(q);if(q.includes("set_config"))return [] as T;if(q.includes('FROM public."Membership"'))return [{id:principal.membershipId}] as T;if(q.includes('FROM public."MembershipRole"'))return [{grantedCount:permissionCount}] as T;return [] as T;}};
 const db:TenantDatabase={$transaction:async<T>(callback:(transaction:TenantTransaction)=>Promise<T>)=>callback(tx)};
 return {handlers:createReportCardHandlers({authenticate:async()=>principal},db),queries};
}
function req(method:string,path:string,payload?:unknown,requestOrigin=origin){return new Request(origin+path,{method,headers:{Cookie:cookie,Origin:requestOrigin,...(payload===undefined?{}:{"Content-Type":"application/json"})},...(payload===undefined?{}:{body:JSON.stringify(payload)})});}
const valid={classId:"70000000-0000-4000-8000-000000000001",academicYearId:"60000000-0000-4000-8000-000000000001",period:"Trimestre 1"};

test("report-card issuance rejects a foreign origin before database writes",async()=>{const f=fixture();const response=await f.handlers.issue(req("POST","/api/school/report-cards",valid,"https://attacker.example"));assert.equal(response.status,403);});
test("report-card issuance validates the class, academic year and period payload",async()=>{const f=fixture();const response=await f.handlers.issue(req("POST","/api/school/report-cards",{...valid,period:" ".repeat(41)}));assert.equal(response.status,400);});
test("report-card endpoints fail closed without both read/create/publish permissions",async()=>{const f=fixture(0);const response=await f.handlers.issue(req("POST","/api/school/report-cards",valid));assert.equal(response.status,403);});
test("report-card preview requires class, year and period filters",async()=>{const f=fixture(1);const response=await f.handlers.preview(req("GET","/api/school/report-cards"));assert.equal(response.status,400);});

test("report-card history reads the immutable snapshot without joining the current Student row",async()=>{
 const f=fixture(1);
 const response=await f.handlers.history(req("GET","/api/school/report-cards?classId="+valid.classId+"&academicYearId="+valid.academicYearId+"&period="+encodeURIComponent(valid.period)));
 assert.equal(response.status,200);
 const history=f.queries.find(q=>q.includes('FROM public."ReportCard" rc'));
 assert.ok(history);
 assert.ok(history.includes('rc."snapshot"'));
 assert.equal(history.includes('JOIN public."Student" st'),false);
});
