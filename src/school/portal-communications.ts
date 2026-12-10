import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";

const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const uuid=(value:unknown):value is string=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const sameOrigin=(request:Request)=>{const origin=request.headers.get("Origin");try{return !!origin&&origin===new URL(origin).origin&&origin===new URL(request.url).origin;}catch{return false;}};
async function readBody(request:Request):Promise<Record<string,unknown>|null>{if(!/^application\\/json(?:\\s*;|\\s*$)/i.test(request.headers.get("content-type")??"")||!request.body)return null;try{const raw=await request.text();if(raw.length>4096)return null;const value:unknown=JSON.parse(raw);return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;}catch{return null;}}
const portalCommunications:TenantRoute=async(request,context,tx)=>{
 const links=await tx.$queryRaw<Array<{parent:boolean;student:boolean}>>`
  SELECT EXISTS(SELECT 1 FROM public."ParentPortalLink" WHERE "organizationId"=${context.organizationId}::uuid AND "userId"=${context.userId}::uuid AND "status"='ACTIVE') AS parent,
         EXISTS(SELECT 1 FROM public."StudentPortalLink" WHERE "organizationId"=${context.organizationId}::uuid AND "userId"=${context.userId}::uuid AND "status"='ACTIVE') AS student
 `;
 const parent=links[0]?.parent===true,student=links[0]?.student===true;
 if(!parent&&!student)return json(403,{error:"Aucun rattachement parent ou élève actif."});
 if(request.method==="GET"){
  const [announcements,notifications,unread]=await Promise.all([
   tx.$queryRaw<Array<Record<string,unknown>>>`
    SELECT "id","title","body","audience","publishedAt","expiresAt"
    FROM public."Announcement"
    WHERE "organizationId"=${context.organizationId}::uuid AND "status"='PUBLISHED'
      AND ("expiresAt" IS NULL OR "expiresAt">now())
      AND (("audience"='ALL_FAMILIES' AND (${parent} OR ${student}))
        OR ("audience"='PARENTS' AND ${parent})
        OR ("audience"='STUDENTS' AND ${student}))
    ORDER BY "publishedAt" DESC NULLS LAST,"createdAt" DESC LIMIT 100
   `,
   tx.$queryRaw<Array<Record<string,unknown>>>`
    SELECT "id","category","title","body","href","readAt","createdAt"
    FROM public."Notification" WHERE "organizationId"=${context.organizationId}::uuid AND "userId"=${context.userId}::uuid
    ORDER BY "createdAt" DESC LIMIT 100
   `,
   tx.$queryRaw<Array<{count:number}>>`
    SELECT count(*)::int AS count FROM public."Notification"
    WHERE "organizationId"=${context.organizationId}::uuid AND "userId"=${context.userId}::uuid AND "readAt" IS NULL
   `
  ]);
  return json(200,{announcements,notifications,unreadCount:unread[0]?.count??0});
 }
 if(request.method==="PATCH"){
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const body=await readBody(request);
  if(!body||Object.keys(body).join(",")!=="notificationId"||!uuid(body.notificationId))return json(400,{error:"Identifiant invalide."});
  const rows=await tx.$queryRaw<Array<{id:string}>>`
   UPDATE public."Notification" SET "readAt"=COALESCE("readAt",now())
   WHERE "id"=${body.notificationId}::uuid AND "organizationId"=${context.organizationId}::uuid
     AND "userId"=${context.userId}::uuid RETURNING "id"
  `;
  if(!rows.length)return json(404,{error:"Notification introuvable."});
  await tx.$queryRaw`INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
   VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'notification.read','Notification',${body.notificationId}::uuid,'{}'::jsonb)`;
  return json(200,{read:true});
 }
 return json(405,{error:"Méthode non autorisée."});
};
export function createPortalCommunicationsHandler(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 return createTenantContextMiddleware(auth,database,portalCommunications);
}
