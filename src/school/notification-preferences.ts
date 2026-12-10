import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const keys=["announcements","attendance","grades","finance","system"] as const;
const defaults={announcements:true,attendance:true,grades:true,finance:true,system:true};
const sameOrigin=(r:Request)=>{try{const o=r.headers.get("Origin");return !!o&&new URL(o).origin===o&&o===new URL(r.url).origin}catch{return false}};
async function readBody(r:Request):Promise<Record<string,unknown>|null>{if(!/^application\/json(?:\s*;|\s*$)/i.test(r.headers.get("content-type")??"")||!r.body)return null;try{const raw=await r.text();if(new TextEncoder().encode(raw).byteLength>4096)return null;const v:unknown=JSON.parse(raw);return v!==null&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null}catch{return null}}
const get:TenantRoute=async(r,c,tx)=>{if(r.method!=="GET")return json(405,{error:"Méthode non autorisée."});const rows=await tx.$queryRaw<Array<Record<string,unknown>>>\`
SELECT "announcements","attendance","grades","finance","system" FROM public."NotificationPreference" WHERE "organizationId"=\${c.organizationId}::uuid AND "userId"=\${c.userId}::uuid\`;return json(200,{preferences:rows[0]??defaults})};
const update:TenantRoute=async(r,c,tx)=>{if(r.method!=="PATCH"||!sameOrigin(r))return json(r.method!=="PATCH"?405:403,{error:"Requête non autorisée."});const b=await readBody(r);if(!b||!Object.keys(b).length||Object.keys(b).some(k=>!keys.includes(k as typeof keys[number]))||Object.values(b).some(v=>typeof v!=="boolean"))return json(400,{error:"Préférences invalides."});
const old=await tx.$queryRaw<Array<Record<string,unknown>>>\`
INSERT INTO public."NotificationPreference"("organizationId","userId") VALUES (\${c.organizationId}::uuid,\${c.userId}::uuid) ON CONFLICT ("organizationId","userId") DO UPDATE SET "updatedAt"=now() RETURNING "announcements","attendance","grades","finance","system"\`;
const v={...defaults,...old[0],...b};const saved=await tx.$queryRaw<Array<Record<string,unknown>>>\`
UPDATE public."NotificationPreference" SET "announcements"=\${v.announcements},"attendance"=\${v.attendance},"grades"=\${v.grades},"finance"=\${v.finance},"system"=\${v.system},"updatedAt"=now() WHERE "organizationId"=\${c.organizationId}::uuid AND "userId"=\${c.userId}::uuid RETURNING "announcements","attendance","grades","finance","system"\`;return json(200,{preferences:saved[0]})};
export function createNotificationPreferenceHandlers(a:Pick<AuthHttpService,"authenticate">,d:TenantDatabase){return{get:createTenantContextMiddleware(a,d,get),update:createTenantContextMiddleware(a,d,update)}}
