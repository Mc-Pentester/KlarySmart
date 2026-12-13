import assert from "node:assert/strict";
import {test} from "node:test";
import {createFinanceHandlers} from "../src/school/finance.js";
import type {AuthPrincipal} from "../src/auth/service.js";
import type {TenantDatabase,TenantTransaction} from "../src/auth/tenant-context.js";
const principal:AuthPrincipal={userId:"30000000-0000-4000-8000-000000000001",organizationId:"10000000-0000-4000-8000-000000000001",membershipId:"40000000-0000-4000-8000-000000000001",sessionId:"90000000-0000-4000-8000-000000000001"};
function fixture(allowed=true){const queries:string[]=[];const values:unknown[][]=[];const tx:TenantTransaction={$queryRaw:async<T>(s:TemplateStringsArray,...v:unknown[]):Promise<T>=>{const q=s.join("?");queries.push(q);values.push(v);if(q.includes("set_config"))return [] as T;if(q.includes('FROM public."Membership"'))return [{id:principal.membershipId}] as T;if(q.includes('FROM public."MembershipRole"'))return [{grantedCount:allowed?1:0}] as T;if(q.includes('INSERT INTO public."FinanceAccount"'))return [{id:"c0000000-0000-4000-8000-000000000001",name:"Caisse principale",type:"CASH",currency:"HTG",openingBalance:"0.00"}] as T;if(q.includes('FROM public."FinanceAccount"'))return [{currency:"HTG",openingBalance:"100.00"}] as T;if(q.includes('FROM public."FinanceLedgerEntry"'))return [{balanceDelta:"0.00"}] as T;return [] as T;}};const db:TenantDatabase={$transaction:async<T>(fn:(t:TenantTransaction)=>Promise<T>)=>fn(tx)};return {handlers:createFinanceHandlers({authenticate:async()=>principal},db),queries,values};}
function req(body:unknown,origin="https://school.example.test"){return new Request("https://school.example.test/api/school/finance",{method:"POST",headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN","Content-Type":"application/json",Origin:origin},body:JSON.stringify(body)});}
test("finance account creation is tenant-scoped",async()=>{const f=fixture();const r=await f.handlers.accountCreate(req({name:"Caisse principale",type:"CASH",currency:"HTG",openingBalance:"1500.00"}));assert.equal(r.status,201);const i=f.queries.findIndex(q=>q.includes('INSERT INTO public."FinanceAccount"'));assert.ok(i>=0);assert.ok(f.values[i].includes(principal.organizationId));});
test("finance writes reject foreign origins",async()=>{const f=fixture();const r=await f.handlers.accountCreate(req({name:"Caisse",type:"CASH",currency:"HTG",openingBalance:"0"},"https://evil.example"));assert.equal(r.status,403);});
test("finance permission is enforced",async()=>{const f=fixture(false);const r=await f.handlers.accountCreate(req({name:"Caisse",type:"CASH",currency:"HTG",openingBalance:"0"}));assert.equal(r.status,403);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."FinanceAccount"')),false);});
test("invalid currency and negative balances are rejected",async()=>{const f=fixture();const a=await f.handlers.accountCreate(req({name:"Caisse",type:"CASH",currency:"HT",openingBalance:"0"}));assert.equal(a.status,400);const b=await f.handlers.accountCreate(req({name:"Caisse",type:"CASH",currency:"HTG",openingBalance:"-1"}));assert.equal(b.status,400);});

test("expense creation refuses to overdraw an account",async()=>{const f=fixture();const r=await f.handlers.expenseCreate(req({accountId:"c0000000-0000-4000-8000-000000000001",category:"Fonctionnement",description:"Achat fournitures",amount:"100.01",reference:null}));assert.equal(r.status,409);assert.equal(f.queries.some(q=>q.includes('INSERT INTO public."SchoolExpense"')),false);});
test("expense creation accepts an amount within the available balance",async()=>{const f=fixture();const r=await f.handlers.expenseCreate(req({accountId:"c0000000-0000-4000-8000-000000000001",category:"Fonctionnement",description:"Achat fournitures",amount:"75.25",reference:null}));assert.equal(r.status,201);assert.ok(f.queries.some(q=>q.includes('INSERT INTO public."SchoolExpense"')));assert.ok(f.queries.some(q=>q.includes("pg_advisory_xact_lock")));});

test("financial reports reject invalid date ranges",async()=>{const f=fixture();const r=await f.handlers.report(new Request("https://school.example.test/api/school/finance/reports?from=2026-13-40",{headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN"}}));assert.equal(r.status,400);});
test("financial reports are tenant-scoped and return period summaries",async()=>{const f=fixture();const r=await f.handlers.report(new Request("https://school.example.test/api/school/finance/reports?from=2026-01-01&to=2026-01-31",{headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN"}}));assert.equal(r.status,200);assert.equal(f.queries.filter(q=>q.includes("GROUP BY")).length,3);});

test("finance dashboard paginates histories independently and remains tenant-scoped",async()=>{
 const f=fixture();
 const response=await f.handlers.dashboard(new Request("https://school.example.test/api/school/finance?invoicePage=2&invoiceLimit=5&paymentPage=3&paymentLimit=7&expensePage=4&expenseLimit=9",{headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN"}}));
 assert.equal(response.status,200);
 const body=await response.json() as {pagination:{invoices:{page:number;limit:number;total:number};openInvoices:{page:number;limit:number;total:number};payments:{page:number;limit:number;total:number};expenses:{page:number;limit:number;total:number}};totals:{received:unknown[];spent:unknown[];receivables:unknown[]}};
 assert.deepEqual(body.pagination,{
  invoices:{page:2,limit:5,total:0},
  openInvoices:{page:1,limit:20,total:0},
  payments:{page:3,limit:7,total:0},
  expenses:{page:4,limit:9,total:0}
 });
 assert.ok(Array.isArray(body.totals.received));
 assert.ok(Array.isArray(body.totals.spent));
 assert.ok(Array.isArray(body.totals.receivables));
 const receivedAggregate=f.queries.find(q=>q.includes('FROM public."SchoolPayment" WHERE "organizationId"')&&q.includes('GROUP BY "currency"'));
 const expenseAggregate=f.queries.find(q=>q.includes('FROM public."SchoolExpense" WHERE "organizationId"')&&q.includes('GROUP BY "currency"'));
 const receivableAggregate=f.queries.find(q=>q.includes('FROM public."StudentInvoice" i LEFT JOIN LATERAL')&&q.includes('GROUP BY i."currency"'));
 assert.ok(receivedAggregate?.includes('COUNT(*)::int AS count'));
 assert.ok(expenseAggregate?.includes('SUM("amount")'));
 assert.ok(receivableAggregate?.includes(`i."status"<>'VOID'`));
 assert.ok(receivableAggregate?.includes('i."amount">COALESCE(p.paid,0)'));

 const invoiceQuery=f.queries.findIndex(q=>q.includes('FROM public."StudentInvoice"')&&q.includes('LIMIT ? OFFSET ?'));
 const paymentQuery=f.queries.findIndex(q=>q.includes('FROM public."SchoolPayment" p JOIN public."StudentInvoice"')&&q.includes('LIMIT ? OFFSET ?'));
 const expenseQuery=f.queries.findIndex(q=>q.includes('FROM public."SchoolExpense"')&&q.includes('LIMIT ? OFFSET ?'));
 assert.ok(invoiceQuery>=0&&paymentQuery>=0&&expenseQuery>=0);
 assert.ok(f.values[invoiceQuery].includes(principal.organizationId));
 assert.deepEqual(f.values[invoiceQuery].slice(-2),[5,5]);
 assert.deepEqual(f.values[paymentQuery].slice(-2),[7,14]);
 assert.deepEqual(f.values[expenseQuery].slice(-2),[9,27]);
});
test("open invoice selector is searched and paginated within the tenant",async()=>{
 const f=fixture();
 const response=await f.handlers.dashboard(new Request("https://school.example.test/api/school/finance?openInvoicePage=2&openInvoiceLimit=5&openInvoiceSearch=Marie",{headers:{Cookie:"__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN"}}));
 assert.equal(response.status,200);
 const body=await response.json() as {pagination:{openInvoices:{page:number;limit:number;total:number}}};
 assert.deepEqual(body.pagination.openInvoices,{page:2,limit:5,total:0});
 const query=f.queries.findIndex(q=>q.includes('FROM public."StudentInvoice" i JOIN public."StudentEnrollment"')&&q.includes("ILIKE")&&q.includes("LIMIT ? OFFSET ?"));
 const count=f.queries.findIndex(q=>q.includes('FROM public."StudentInvoice" i JOIN public."StudentEnrollment"')&&q.includes("ILIKE")&&!q.includes("LIMIT ? OFFSET ?"));
 assert.ok(query>=0&&count>=0);
 assert.ok(f.values[query].includes(principal.organizationId));
 assert.ok(f.values[count].includes(principal.organizationId));
 assert.deepEqual(f.values[query].slice(-2),[5,5]);
 assert.ok(f.values[query].includes("Marie"));
});
