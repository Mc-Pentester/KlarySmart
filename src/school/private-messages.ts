import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const sameOrigin=(r:Request)=>{const o=r.headers.get("Origin");try{return !!o&&o===new URL(o).origin&&o===new URL(r.url).origin;}catch{return false;}};
async function input(r:Request):Promise<Record<string,unknown>|null>{if(!/^application\/json(?:\s*;|\s*$)/i.test(r.headers.get("content-type")??"")||!r.body)return null;try{const raw=await r.text();if(new TextEncoder().encode(raw).byteLength>8192)return null;const v:unknown=JSON.parse(raw);return v!==null&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;}catch{return null;}}
function validText(v:unknown,max:number):v is string{return typeof v==="string"&&v.trim().length>0&&v.length<=max;}
const parentRoute:TenantRoute=async(r,c,tx)=>{
 if(r.method==="GET"){
  const links=await tx.$queryRaw<Array<{active:boolean}>>`SELECT EXISTS(SELECT 1 FROM public."ParentPortalLink" WHERE "organizationId"=${c.organizationId}::uuid AND "userId"=${c.userId}::uuid AND "status"='ACTIVE') AS active`;
  if(links[0]?.active!==true)return json(403,{error:"Un rattachement parent actif est requis."});
  const threads=await tx.$queryRaw<Array<Record<string,unknown>>>`SELECT t."id",t."subject",t."status",t."createdAt",t."updatedAt",
    COALESCE(json_agg(json_build_object('id',m."id",'senderType',m."senderType",'body',m."body",'createdAt',m."createdAt",'readAt',m."readAt") ORDER BY m."createdAt") FILTER (WHERE m."id" IS NOT NULL),'[]'::json) AS messages
    FROM public."SchoolMessageThread" t LEFT JOIN public."SchoolMessage" m ON m."organizationId"=t."organizationId" AND m."threadId"=t."id"
    WHERE t."organizationId"=${c.organizationId}::uuid AND t."parentUserId"=${c.userId}::uuid
    GROUP BY t."id" ORDER BY t."updatedAt" DESC LIMIT 50`;
  return json(200,{threads});
 }
 if(r.method==="POST"){
  if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
  const b=await input(r);if(!b||Object.keys(b).sort().join(",")!=="body,subject"||!validText(b.subject,160)||!validText(b.body,5000))return json(400,{error:"Sujet ou message invalide."});
  const link=await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM public."ParentPortalLink" WHERE "organizationId"=${c.organizationId}::uuid AND "userId"=${c.userId}::uuid AND "status"='ACTIVE' LIMIT 1`;
  if(!link.length)return json(403,{error:"Un rattachement parent actif est requis."});
  const id=randomUUID(),messageId=randomUUID();
  await tx.$queryRaw`INSERT INTO public."SchoolMessageThread"("id","organizationId","parentUserId","subject") VALUES (${id}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,${b.subject.trim()})`;
  await tx.$queryRaw`INSERT INTO public."SchoolMessage"("id","organizationId","threadId","senderUserId","senderType","body") VALUES (${messageId}::uuid,${c.organizationId}::uuid,${id}::uuid,${c.userId}::uuid,'PARENT',${b.body.trim()})`;
  await tx.$queryRaw`INSERT INTO public."Notification"("id","organizationId","userId","category","title","body","href","dedupeKey")
    SELECT DISTINCT gen_random_uuid(),${c.organizationId}::uuid,m."userId",'MESSAGE','Nouveau message d’un parent',${b.subject.trim().slice(0,500)},'/communications',${"message:"+messageId+":staff:"}||m."userId"::text
    FROM public."Membership" m JOIN public."MembershipRole" mr ON mr."organizationId"=m."organizationId" AND mr."membershipId"=m."id"
    JOIN public."RolePermission" rp ON rp."roleId"=mr."roleId" JOIN public."Permission" p ON p."id"=rp."permissionId" AND p."key"='message.read'
    WHERE m."organizationId"=${c.organizationId}::uuid AND m."status"='ACTIVE' AND m."userId"<>${c.userId}::uuid
      AND public.notification_preference_enabled(${c.organizationId}::uuid,m."userId",'MESSAGE')
    ON CONFLICT ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`;
  await tx.$queryRaw`INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'message.thread.created','SchoolMessageThread',${id}::uuid,'{}'::jsonb)`;
  return json(201,{threadId:id,messageId});
 }
 if(r.method==="PATCH"){
  if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
  const b=await input(r);
  if(!b)return json(400,{error:"Requête invalide."});
  if(b.markRead===true&&Object.keys(b).sort().join(",")==="markRead,threadId"&&uuid(b.threadId)){
   const link=await tx.$queryRaw<Array<{active:boolean}>>`SELECT EXISTS(SELECT 1 FROM public."ParentPortalLink" WHERE "organizationId"=${c.organizationId}::uuid AND "userId"=${c.userId}::uuid AND "status"='ACTIVE') AS active`;
   if(link[0]?.active!==true)return json(403,{error:"Un rattachement parent actif est requis."});
   await tx.$queryRaw`UPDATE public."SchoolMessage" m SET "readAt"=now() FROM public."SchoolMessageThread" t
    WHERE t."organizationId"=m."organizationId" AND t."id"=m."threadId" AND t."organizationId"=${c.organizationId}::uuid
      AND t."id"=${b.threadId}::uuid AND t."parentUserId"=${c.userId}::uuid AND m."senderType"='STAFF' AND m."readAt" IS NULL`;
   await tx.$queryRaw`INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'message.parent_read','SchoolMessageThread',${b.threadId}::uuid,'{}'::jsonb)`;
   return json(200,{read:true});
  }
  if(Object.keys(b).sort().join(",")!=="body,threadId"||!uuid(b.threadId)||!validText(b.body,5000))return json(400,{error:"Conversation ou message invalide."});
  const link=await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM public."ParentPortalLink" WHERE "organizationId"=${c.organizationId}::uuid AND "userId"=${c.userId}::uuid AND "status"='ACTIVE' LIMIT 1`;
  if(!link.length)return json(403,{error:"Un rattachement parent actif est requis."});
  const thread=await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM public."SchoolMessageThread" WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.threadId}::uuid AND "parentUserId"=${c.userId}::uuid AND "status"='OPEN' FOR UPDATE`;
  if(!thread.length)return json(404,{error:"Conversation introuvable ou fermée."});
  const id=randomUUID();await tx.$queryRaw`INSERT INTO public."SchoolMessage"("id","organizationId","threadId","senderUserId","senderType","body") VALUES (${id}::uuid,${c.organizationId}::uuid,${b.threadId}::uuid,${c.userId}::uuid,'PARENT',${b.body.trim()})`;
  await tx.$queryRaw`UPDATE public."SchoolMessageThread" SET "updatedAt"=now() WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.threadId}::uuid`;
  await tx.$queryRaw`INSERT INTO public."Notification"("id","organizationId","userId","category","title","body","href","dedupeKey")
    SELECT DISTINCT gen_random_uuid(),${c.organizationId}::uuid,m."userId",'MESSAGE','Réponse d’un parent',${b.body.trim().slice(0,500)},'/communications',${"message:"+id+":staff:"}||m."userId"::text
    FROM public."Membership" m JOIN public."MembershipRole" mr ON mr."organizationId"=m."organizationId" AND mr."membershipId"=m."id"
    JOIN public."RolePermission" rp ON rp."roleId"=mr."roleId" JOIN public."Permission" p ON p."id"=rp."permissionId" AND p."key"='message.read'
    WHERE m."organizationId"=${c.organizationId}::uuid AND m."status"='ACTIVE' AND m."userId"<>${c.userId}::uuid
      AND public.notification_preference_enabled(${c.organizationId}::uuid,m."userId",'MESSAGE')
    ON CONFLICT ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`;
  await tx.$queryRaw`INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'message.parent_reply','SchoolMessageThread',${b.threadId}::uuid,'{}'::jsonb)`;
  return json(201,{messageId:id});
 }

 return json(405,{error:"Méthode non autorisée."});
};
const staffRoute:TenantRoute=async(r,c,tx)=>{
 if(r.method==="GET"){
  const threads=await tx.$queryRaw<Array<Record<string,unknown>>>`SELECT t."id",t."parentUserId",u."displayName" AS "parentName",t."subject",t."status",t."createdAt",t."updatedAt",
   COALESCE(json_agg(json_build_object('id',m."id",'senderType',m."senderType",'body',m."body",'createdAt',m."createdAt",'readAt',m."readAt") ORDER BY m."createdAt") FILTER (WHERE m."id" IS NOT NULL),'[]'::json) AS messages
   FROM public."SchoolMessageThread" t JOIN public."User" u ON u."id"=t."parentUserId"
   LEFT JOIN public."SchoolMessage" m ON m."organizationId"=t."organizationId" AND m."threadId"=t."id"
   WHERE t."organizationId"=${c.organizationId}::uuid GROUP BY t."id",u."displayName" ORDER BY t."updatedAt" DESC LIMIT 100`;
  return json(200,{threads});
 }
 if(r.method==="PATCH"){
  if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
  const b=await input(r);
  if(!b)return json(400,{error:"Requête invalide."});
  if(b.markRead===true&&Object.keys(b).sort().join(",")==="markRead,threadId"&&uuid(b.threadId)){
   await tx.$queryRaw`UPDATE public."SchoolMessage" m SET "readAt"=now() FROM public."SchoolMessageThread" t
    WHERE t."organizationId"=m."organizationId" AND t."id"=m."threadId" AND t."organizationId"=${c.organizationId}::uuid
      AND t."id"=${b.threadId}::uuid AND m."senderType"='PARENT' AND m."readAt" IS NULL`;
   await tx.$queryRaw`INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'message.staff_read','SchoolMessageThread',${b.threadId}::uuid,'{}'::jsonb)`;
   return json(200,{read:true});
  }
  if(Object.keys(b).join(",")!=="threadId"||!uuid(b.threadId))return json(400,{error:"Conversation invalide."});
  const closed=await tx.$queryRaw<Array<{id:string}>>`UPDATE public."SchoolMessageThread" SET "status"='CLOSED',"updatedAt"=now() WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.threadId}::uuid AND "status"='OPEN' RETURNING "id"`;
  if(!closed.length)return json(404,{error:"Conversation introuvable ou déjà fermée."});
  await tx.$queryRaw`INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'message.thread.closed','SchoolMessageThread',${b.threadId}::uuid,'{}'::jsonb)`;
  return json(200,{closed:true});
 }
 if(r.method==="POST"){
  if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
  const b=await input(r);if(!b||Object.keys(b).sort().join(",")!=="body,threadId"||!uuid(b.threadId)||!validText(b.body,5000))return json(400,{error:"Conversation ou message invalide."});
  const thread=await tx.$queryRaw<Array<{id:string;parentUserId:string}>>`SELECT "id","parentUserId" FROM public."SchoolMessageThread" WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.threadId}::uuid AND "status"='OPEN' FOR UPDATE`;
  if(!thread.length)return json(404,{error:"Conversation introuvable ou fermée."});
  const parentLink=await tx.$queryRaw<Array<{active:boolean}>>`SELECT EXISTS(SELECT 1 FROM public."ParentPortalLink" WHERE "organizationId"=${c.organizationId}::uuid AND "userId"=${thread[0].parentUserId}::uuid AND "status"='ACTIVE') AS active`;
  if(parentLink[0]?.active!==true)return json(409,{error:"Le rattachement parent est inactif. La réponse n’a pas été envoyée."});
  const id=randomUUID();await tx.$queryRaw`INSERT INTO public."SchoolMessage"("id","organizationId","threadId","senderUserId","senderType","body") VALUES (${id}::uuid,${c.organizationId}::uuid,${b.threadId}::uuid,${c.userId}::uuid,'STAFF',${b.body.trim()})`;
  await tx.$queryRaw`UPDATE public."SchoolMessageThread" SET "updatedAt"=now() WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.threadId}::uuid`;
  await tx.$queryRaw`INSERT INTO public."Notification"("id","organizationId","userId","category","title","body","href","dedupeKey")
    SELECT ${randomUUID()}::uuid,m."organizationId",m."userId",'MESSAGE','Nouvelle réponse de l’établissement',${String(b.body).trim().slice(0,500)},'/portail/parents',${"message:"+id}
    FROM public."Membership" m
    WHERE m."organizationId"=${c.organizationId}::uuid AND m."userId"=${thread[0].parentUserId}::uuid
      AND public.notification_preference_enabled(${c.organizationId}::uuid,m."userId",'MESSAGE')`;
  await tx.$queryRaw`INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'message.staff_reply','SchoolMessageThread',${b.threadId}::uuid,'{}'::jsonb)`;
  return json(201,{messageId:id});
 }
 return json(405,{error:"Méthode non autorisée."});
};
export function createPrivateMessageHandlers(auth:Pick<AuthHttpService,"authenticate">,db:TenantDatabase){
 return {
  parent:createTenantContextMiddleware(auth,db,parentRoute),
  staffList:createTenantContextMiddleware(auth,db,requirePermissions(["message.read"],staffRoute)),
  staffReply:createTenantContextMiddleware(auth,db,requirePermissions(["message.read","message.reply"],staffRoute)),
 };
}
