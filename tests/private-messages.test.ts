import test from "node:test";
import assert from "node:assert/strict";
import {createPrivateMessageHandlers} from "../src/school/private-messages.js";
const ids={userId:"11111111-1111-4111-8111-111111111111",organizationId:"22222222-2222-4222-8222-222222222222",membershipId:"33333333-3333-4333-8333-333333333333",sessionId:"44444444-4444-4444-8444-444444444444"};
const cookie="__Host-klarysmart_session=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN";
function setup(active=true){const seen:string[]=[];const db={$transaction:async(fn:(tx:any)=>Promise<any>)=>fn({$queryRaw:async(s:TemplateStringsArray)=>{const q=s.join("");seen.push(q);if(q.includes("SELECT m."))return[{id:ids.membershipId}];if(q.includes('COUNT(DISTINCT permission."key")'))return[{grantedCount:2}];if(q.includes('SET "status"=\'CLOSED\''))return[{id:"55555555-5555-4555-8555-555555555555"}];if(q.includes('FROM public."SchoolMessageThread"')&&q.includes("FOR UPDATE"))return[{id:"55555555-5555-4555-8555-555555555555",parentUserId:ids.userId}];if(q.includes("SELECT EXISTS"))return[{active}];if(q.includes('FROM public."ParentPortalLink"'))return active?[{id:"55555555-5555-4555-8555-555555555555"}]:[];if(q.includes('INSERT INTO public."SchoolMessageThread"'))return[];if(q.includes('INSERT INTO public."SchoolMessage"'))return[];return[];}})};return{handlers:createPrivateMessageHandlers({authenticate:async()=>ids} as never,db as never),seen};}
function req(method:string,url:string,payload?:unknown){return new Request("https://school.test"+url,{method,headers:{cookie,origin:"https://school.test",...(payload?{"content-type":"application/json"}:{})},...(payload?{body:JSON.stringify(payload)}:{})});}
test("parent cannot open a conversation without active portal link",async()=>{const f=setup(false);const r=await f.handlers.parent(req("POST","/api/portal/messages",{subject:"Question",body:"Bonjour"}));assert.equal(r.status,403);});
test("parent creates a thread without choosing a recipient",async()=>{const f=setup();const r=await f.handlers.parent(req("POST","/api/portal/messages",{subject:"Question",body:"Bonjour"}));assert.equal(r.status,201);assert.ok(f.seen.some(q=>q.includes('INSERT INTO public."SchoolMessageThread"')));assert.ok(f.seen.some(q=>q.includes('INSERT INTO public."Notification"')&&q.includes("'MESSAGE'")));});
test("parent thread creation rejects cross-origin requests",async()=>{const f=setup();const r=await f.handlers.parent(new Request("https://school.test/api/portal/messages",{method:"POST",headers:{cookie,origin:"https://evil.test","content-type":"application/json"},body:JSON.stringify({subject:"Question",body:"Bonjour"})}));assert.equal(r.status,403);});
test("parent message validates subject and body",async()=>{const f=setup();const r=await f.handlers.parent(req("POST","/api/portal/messages",{subject:"",body:""}));assert.equal(r.status,400);});

test("parent inbox does not mark every thread as read on list load",async()=>{
 const f=setup();const r=await f.handlers.parent(req("GET","/api/portal/messages"));
 assert.equal(r.status,200);
 assert.ok(!f.seen.some(q=>q.includes('UPDATE public."SchoolMessage"')));
});

test("staff closes a conversation with an audit event",async()=>{
 const f=setup();const r=await f.handlers.staffReply(new Request("https://school.test/api/school/messages",{method:"PATCH",headers:{cookie,origin:"https://school.test","content-type":"application/json"},body:JSON.stringify({threadId:"55555555-5555-4555-8555-555555555555"})}));
 assert.equal(r.status,200);
 assert.ok(f.seen.some(q=>q.includes('SET "status"=\'CLOSED\'')));
 assert.ok(f.seen.some(q=>q.includes("'message.thread.closed'")));
});

test("parent explicitly marks only their thread replies as read",async()=>{
 const f=setup();const r=await f.handlers.parent(req("PATCH","/api/portal/messages",{threadId:"55555555-5555-4555-8555-555555555555",markRead:true}));
 assert.equal(r.status,200);assert.ok(f.seen.some(q=>q.includes('UPDATE public."SchoolMessage"')&&q.includes('"senderType"=\'STAFF\'')));
});
test("staff explicitly marks a parent thread as read",async()=>{
 const f=setup();const r=await f.handlers.staffReply(new Request("https://school.test/api/school/messages",{method:"PATCH",headers:{cookie,origin:"https://school.test","content-type":"application/json"},body:JSON.stringify({threadId:"55555555-5555-4555-8555-555555555555",markRead:true})}));
 assert.equal(r.status,200);assert.ok(f.seen.some(q=>q.includes('UPDATE public."SchoolMessage"')&&q.includes('"senderType"=\'PARENT\'')));
});
 
test("staff cannot reply when the parent's portal link is inactive",async()=>{
 const f=setup(false);
 const r=await f.handlers.staffReply(new Request("https://school.test/api/school/messages",{method:"POST",headers:{cookie,origin:"https://school.test","content-type":"application/json"},body:JSON.stringify({threadId:"55555555-5555-4555-8555-555555555555",body:"Réponse"})}));
 assert.equal(r.status,409);
 assert.ok(!f.seen.some(q=>q.includes('INSERT INTO public."SchoolMessage"')));
});
