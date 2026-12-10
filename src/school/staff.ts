import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type JsonObject = Record<string, unknown>;
type StaffRow = {
  id: string; employeeNumber: string; firstName: string; lastName: string;
  email: string | null; phone: string | null; position: string; department: string | null;
  hireDate: Date | string | null; status: string; campusId: string | null;
  campusName?: string | null; createdAt: Date | string; updatedAt: Date | string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUSES = ["ACTIVE", "ON_LEAVE", "INACTIVE", "TERMINATED"] as const;

function json(status: number, body: unknown, extra: Record<string,string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer", ...extra,
  }});
}
async function readJson(request: Request): Promise<JsonObject | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("Content-Type") ?? "") || !request.body) return null;
  const reader=request.body.getReader(); const chunks:Uint8Array[]=[]; let total=0;
  try { while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
    if(total>8192){await reader.cancel();return null;}chunks.push(value);} }
  catch { return null; } finally { reader.releaseLock(); }
  try { const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    const parsed:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    return parsed!==null&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed as JsonObject:null;
  } catch { return null; }
}
function sameOrigin(request:Request):boolean {
  const origin=request.headers.get("Origin");if(!origin)return false;
  try{return origin===new URL(request.url).origin;}catch{return false;}
}
function staffId(request:Request):string|null {
  return new URL(request.url).pathname.match(/\/staff\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/?$/i)?.[1]??null;
}
function dateValue(value:unknown):string|null|undefined {
  if(value===null||value==="")return null;
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return undefined;
  const date=new Date(value+"T00:00:00.000Z");
  return Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==value||date.getTime()>Date.now()?undefined:value;
}
function listRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="GET")return json(405,{error:"Méthode non autorisée."},{Allow:"GET"});
  const url=new URL(request.url),search=(url.searchParams.get("search")??"").trim().slice(0,100);
  const campusId=url.searchParams.get("campusId")||null,status=url.searchParams.get("status")||null;
  const pageRaw=Number(url.searchParams.get("page")??"1"),page=Number.isInteger(pageRaw)?Math.min(100000,Math.max(1,pageRaw)):1;
  const limitRaw=Number(url.searchParams.get("limit")??"20"),limit=Number.isInteger(limitRaw)?Math.min(50,Math.max(1,limitRaw)):20;
  if(campusId!==null&&!UUID.test(campusId))return json(400,{error:"Campus invalide."});
  if(status!==null&&!STATUSES.includes(status as typeof STATUSES[number]))return json(400,{error:"Statut invalide."});
  const rows=await tx.$queryRaw<StaffRow[]> `
   SELECT s."id",s."employeeNumber",s."firstName",s."lastName",s."email",s."phone",
    s."position",s."department",s."hireDate",s."status"::text AS "status",s."campusId",
    c."name" AS "campusName",s."createdAt",s."updatedAt"
   FROM public."StaffMember" s LEFT JOIN public."Campus" c
    ON c."organizationId"=s."organizationId" AND c."id"=s."campusId"
   WHERE s."organizationId"=${context.organizationId}::uuid
    AND (${search}='' OR s."employeeNumber" ILIKE '%'||${search}||'%' OR s."firstName" ILIKE '%'||${search}||'%' OR s."lastName" ILIKE '%'||${search}||'%' OR s."position" ILIKE '%'||${search}||'%')
    AND (${campusId}::uuid IS NULL OR s."campusId"=${campusId}::uuid)
    AND (${status}::text IS NULL OR s."status"::text=${status})
   ORDER BY s."lastName",s."firstName",s."employeeNumber" LIMIT ${limit} OFFSET ${(page-1)*limit}
  `;
  const count=await tx.$queryRaw<Array<{count:number}>>`
   SELECT count(*)::int AS "count" FROM public."StaffMember" s
   WHERE s."organizationId"=${context.organizationId}::uuid
    AND (${search}='' OR s."employeeNumber" ILIKE '%'||${search}||'%' OR s."firstName" ILIKE '%'||${search}||'%' OR s."lastName" ILIKE '%'||${search}||'%' OR s."position" ILIKE '%'||${search}||'%')
    AND (${campusId}::uuid IS NULL OR s."campusId"=${campusId}::uuid)
    AND (${status}::text IS NULL OR s."status"::text=${status})
  `;
  return json(200,{staff:rows,total:count[0]?.count??0,page,limit});
 };
}
function createRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="POST")return json(405,{error:"Méthode non autorisée."},{Allow:"POST"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const body=await readJson(request);
  const allowed=["employeeNumber","firstName","lastName","email","phone","position","department","hireDate","campusId"];
  if(!body||Object.keys(body).some(k=>!allowed.includes(k))||
    !["employeeNumber","firstName","lastName","position"].every(k=>Object.hasOwn(body,k)))return json(400,{error:"Corps JSON invalide."});
  const employeeNumber=typeof body.employeeNumber==="string"?body.employeeNumber.trim().toUpperCase():"";
  const firstName=typeof body.firstName==="string"?body.firstName.trim():"";
  const lastName=typeof body.lastName==="string"?body.lastName.trim():"";
  const position=typeof body.position==="string"?body.position.trim():"";
  const email=body.email===undefined||body.email===""?null:typeof body.email==="string"?body.email.trim().toLowerCase():undefined;
  const phone=body.phone===undefined||body.phone===""?null:typeof body.phone==="string"?body.phone.trim():undefined;
  const department=body.department===undefined||body.department===""?null:typeof body.department==="string"?body.department.trim():undefined;
  const hireDate=body.hireDate===undefined?null:dateValue(body.hireDate);
  const campusId=body.campusId===undefined||body.campusId===""?null:body.campusId;
  if(!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(employeeNumber)||firstName.length<1||firstName.length>100||
    lastName.length<1||lastName.length>100||position.length<1||position.length>120||
    email===undefined||(email!==null&&(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))||
    phone===undefined||(phone!==null&&(phone.length<3||phone.length>30))||
    department===undefined||(department!==null&&(department.length<1||department.length>120))||
    hireDate===undefined||(campusId!==null&&(typeof campusId!=="string"||!UUID.test(campusId))))
    return json(400,{error:"Informations du membre du personnel invalides."});
  const rows=await tx.$queryRaw<StaffRow[]> `
   INSERT INTO public."StaffMember" ("id","organizationId","campusId","employeeNumber","firstName","lastName","email","phone","position","department","hireDate")
   VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${campusId}::uuid,${employeeNumber},${firstName},${lastName},${email},${phone},${position},${department},${hireDate}::date)
   ON CONFLICT ("organizationId","employeeNumber") DO NOTHING
   RETURNING "id","employeeNumber","firstName","lastName","email","phone","position","department","hireDate","status"::text AS "status","campusId","createdAt","updatedAt"
  `;
  if(!rows.length)return json(409,{error:"Ce matricule existe déjà dans cet établissement."});
  return json(201,{staffMember:rows[0]});
 };
}
function updateRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="PATCH")return json(405,{error:"Méthode non autorisée."},{Allow:"PATCH"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const id=staffId(request),body=await readJson(request);
  const allowed=["firstName","lastName","email","phone","position","department","hireDate","campusId","status"];
  if(!id||!body||Object.keys(body).length===0||Object.keys(body).some(k=>!allowed.includes(k)))return json(400,{error:"Corps JSON ou identifiant invalide."});
  const firstName=body.firstName===undefined?null:typeof body.firstName==="string"?body.firstName.trim():"";
  const lastName=body.lastName===undefined?null:typeof body.lastName==="string"?body.lastName.trim():"";
  const position=body.position===undefined?null:typeof body.position==="string"?body.position.trim():"";
  const email=body.email===undefined?undefined:body.email===null||body.email===""?null:typeof body.email==="string"?body.email.trim().toLowerCase():"";
  const phone=body.phone===undefined?undefined:body.phone===null||body.phone===""?null:typeof body.phone==="string"?body.phone.trim():"";
  const department=body.department===undefined?undefined:body.department===null||body.department===""?null:typeof body.department==="string"?body.department.trim():"";
  const hireDate=body.hireDate===undefined?undefined:dateValue(body.hireDate);
  const campusId=body.campusId===undefined?undefined:body.campusId===null||body.campusId===""?null:body.campusId;
  const status=body.status===undefined?undefined:body.status;
  if(firstName===""||firstName!==null&&firstName!==undefined&&firstName.length>100||
    lastName===""||lastName!==null&&lastName!==undefined&&lastName.length>100||
    position===""||position!==null&&position!==undefined&&position.length>120||
    email===""||email!==undefined&&email!==null&&(typeof email!=="string"||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))||
    phone===""||phone!==undefined&&phone!==null&&(typeof phone!=="string"||phone.length<3||phone.length>30)||
    department===""||department!==undefined&&department!==null&&(typeof department!=="string"||department.length>120)||
    hireDate===undefined&&body.hireDate!==undefined||
    campusId!==undefined&&campusId!==null&&(typeof campusId!=="string"||!UUID.test(campusId))||
    status!==undefined&&(typeof status!=="string"||!STATUSES.includes(status as typeof STATUSES[number])))
    return json(400,{error:"Informations du membre du personnel invalides."});
  const rows=await tx.$queryRaw<StaffRow[]> `
   UPDATE public."StaffMember" SET
    "firstName"=COALESCE(${firstName},"firstName"),"lastName"=COALESCE(${lastName},"lastName"),
    "position"=COALESCE(${position},"position"),
    "email"=CASE WHEN ${body.email!==undefined} THEN ${email??null} ELSE "email" END,
    "phone"=CASE WHEN ${body.phone!==undefined} THEN ${phone??null} ELSE "phone" END,
    "department"=CASE WHEN ${body.department!==undefined} THEN ${department??null} ELSE "department" END,
    "hireDate"=CASE WHEN ${body.hireDate!==undefined} THEN ${hireDate??null}::date ELSE "hireDate" END,
    "campusId"=CASE WHEN ${body.campusId!==undefined} THEN ${campusId??null}::uuid ELSE "campusId" END,
    "status"=COALESCE(${status}::public."StaffStatus","status"),"updatedAt"=now()
   WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid
   RETURNING "id","employeeNumber","firstName","lastName","email","phone","position","department","hireDate","status"::text AS "status","campusId","createdAt","updatedAt"
  `;
  return rows.length?json(200,{staffMember:rows[0]}):json(404,{error:"Membre du personnel introuvable."});
 };
}

/** HR staff records are separate from login accounts and salary data. */
export function createStaffRouteHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 const protect=(permission:string,route:TenantRoute)=>createTenantContextMiddleware(auth,database,requirePermissions([permission],route));
 return {list:protect("staff.read",listRoute()),create:protect("staff.create",createRoute()),update:protect("staff.update",updateRoute())};
}
