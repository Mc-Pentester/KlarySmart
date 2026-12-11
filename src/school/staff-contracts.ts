import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type JsonObject = Record<string, unknown>;
type ContractType = "PERMANENT"|"FIXED_TERM"|"TEMPORARY"|"CONSULTANT"|"INTERN"|"OTHER";
type ContractStatus = "DRAFT"|"ACTIVE"|"EXPIRED"|"TERMINATED";
type ContractRow = { id:string; staffMemberId:string; contractNumber:string; contractType:ContractType; status:ContractStatus; startDate:string|Date; endDate:string|Date|null; renewalDate:string|Date|null; signedAt:string|Date|null; notes:string|null; createdAt:string|Date; updatedAt:string|Date; staffFirstName?:string; staffLastName?:string; employeeNumber?:string };
const TYPES:ContractType[]=["PERMANENT","FIXED_TERM","TEMPORARY","CONSULTANT","INTERN","OTHER"];
const STATUSES:ContractStatus[]=["DRAFT","ACTIVE","EXPIRED","TERMINATED"];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function json(status:number,body:unknown):Response{return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});}
function sameOrigin(request:Request):boolean{const origin=request.headers.get("Origin");try{return !!origin&&origin===new URL(request.url).origin;}catch{return false;}}
async function bodyOf(request:Request):Promise<JsonObject|null>{
 if(!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("Content-Type")??"")||!request.body)return null;
 const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>12000){await reader.cancel();return null;}chunks.push(value);}}catch{return null;}finally{reader.releaseLock();}
 try{const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}const v:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));return v!==null&&typeof v==="object"&&!Array.isArray(v)?v as JsonObject:null;}catch{return null;}
}
function date(v:unknown):string|null|undefined{if(v===null||v==="")return null;if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return undefined;const d=new Date(v+"T00:00:00.000Z");return Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==v?undefined:v;}
function contractId(request:Request):string|null{return new URL(request.url).pathname.match(/\/contracts\/([0-9a-f-]{36})(?:\/history)?\/?$/i)?.[1]??null;}
function listRoute():TenantRoute{return async(request,ctx,tx)=>{
 if(request.method!=="GET")return json(405,{error:"Méthode non autorisée."});
 const staffId=new URL(request.url).searchParams.get("staffMemberId"),status=new URL(request.url).searchParams.get("status");
 if(staffId&&!UUID.test(staffId)||status&&!STATUSES.includes(status as ContractStatus))return json(400,{error:"Filtre invalide."});
 const rows=await tx.$queryRaw<ContractRow[]> `
 SELECT c."id",c."staffMemberId",c."contractNumber",c."contractType"::text AS "contractType",c."status"::text AS "status",c."startDate",c."endDate",c."renewalDate",c."signedAt",c."notes",c."createdAt",c."updatedAt",s."firstName" AS "staffFirstName",s."lastName" AS "staffLastName",s."employeeNumber"
 FROM public."StaffContract" c JOIN public."StaffMember" s ON s."organizationId"=c."organizationId" AND s."id"=c."staffMemberId"
 WHERE c."organizationId"=${ctx.organizationId}::uuid AND (${staffId}::uuid IS NULL OR c."staffMemberId"=${staffId}::uuid) AND (${status}::text IS NULL OR c."status"::text=${status})
 ORDER BY c."startDate" DESC,c."contractNumber" LIMIT 200`;
 return json(200,{contracts:rows});
};}
function createRoute():TenantRoute{return async(request,ctx,tx)=>{
 if(request.method!=="POST")return json(405,{error:"Méthode non autorisée."});
 if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
 const b=await bodyOf(request),keys=["staffMemberId","contractNumber","contractType","startDate","endDate","renewalDate","signedAt","notes"];
 if(!b||Object.keys(b).some(k=>!keys.includes(k))||!keys.slice(0,4).every(k=>Object.hasOwn(b,k)))return json(400,{error:"Corps du contrat invalide."});
 const staff=typeof b.staffMemberId==="string"?b.staffMemberId:"",number=typeof b.contractNumber==="string"?b.contractNumber.trim().toUpperCase():"",type=b.contractType as ContractType,start=date(b.startDate),end=b.endDate===undefined?null:date(b.endDate),renewal=b.renewalDate===undefined?null:date(b.renewalDate),signed=b.signedAt===undefined?null:date(b.signedAt),notes=b.notes===undefined||b.notes===null||b.notes===""?null:typeof b.notes==="string"?b.notes.trim():undefined;
 if(!UUID.test(staff)||number.length<1||number.length>50||!TYPES.includes(type)||!start||end===undefined||renewal===undefined||signed===undefined||notes===undefined||notes!==null&&notes.length>4000||end!==null&&end<start||renewal!==null&&renewal<start)return json(400,{error:"Dates ou informations du contrat invalides."});
 const rows=await tx.$queryRaw<ContractRow[]> `
 INSERT INTO public."StaffContract" ("id","organizationId","staffMemberId","contractNumber","contractType","status","startDate","endDate","renewalDate","signedAt","notes","createdByUserId")
 SELECT ${randomUUID()}::uuid,${ctx.organizationId}::uuid,s."id",${number},${type}::public."StaffContractType",'DRAFT',${start}::date,${end}::date,${renewal}::date,${signed}::date,${notes},${ctx.userId}::uuid
 FROM public."StaffMember" s WHERE s."organizationId"=${ctx.organizationId}::uuid AND s."id"=${staff}::uuid
 ON CONFLICT DO NOTHING
 RETURNING "id","staffMemberId","contractNumber","contractType"::text AS "contractType","status"::text AS "status","startDate","endDate","renewalDate","signedAt","notes","createdAt","updatedAt"`;
 if(!rows.length)return json(409,{error:"Personnel introuvable dans cet établissement ou numéro de contrat déjà utilisé."});
 const c=rows[0];
 await tx.$queryRaw`INSERT INTO public."StaffContractHistory" ("id","organizationId","contractId","eventType","snapshot","actorUserId") VALUES (${randomUUID()}::uuid,${ctx.organizationId}::uuid,${c.id}::uuid,'CREATED',${JSON.stringify(c)}::jsonb,${ctx.userId}::uuid) RETURNING "id"`;
 return json(201,{contract:c});
};}
function updateRoute():TenantRoute{return async(request,ctx,tx)=>{
 if(request.method!=="PATCH")return json(405,{error:"Méthode non autorisée."});
 if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
 const id=contractId(request),b=await bodyOf(request),keys=["contractNumber","contractType","status","startDate","endDate","renewalDate","signedAt","notes"];
 if(!id||!b||!Object.keys(b).length||Object.keys(b).some(k=>!keys.includes(k)))return json(400,{error:"Contrat ou corps invalide."});
 const number=b.contractNumber===undefined?undefined:typeof b.contractNumber==="string"?b.contractNumber.trim().toUpperCase():"",type=b.contractType as ContractType|undefined,status=b.status as ContractStatus|undefined,start=b.startDate===undefined?undefined:date(b.startDate),end=b.endDate===undefined?undefined:date(b.endDate),renewal=b.renewalDate===undefined?undefined:date(b.renewalDate),signed=b.signedAt===undefined?undefined:date(b.signedAt),notes=b.notes===undefined?undefined:b.notes===null||b.notes===""?null:typeof b.notes==="string"?b.notes.trim():"";
 if(number!==undefined&&(!number||number.length>50)||type!==undefined&&!TYPES.includes(type)||status!==undefined&&!STATUSES.includes(status)||start===undefined&&b.startDate!==undefined||end===undefined&&b.endDate!==undefined||renewal===undefined&&b.renewalDate!==undefined||signed===undefined&&b.signedAt!==undefined||notes!==undefined&&notes!==null&&(typeof notes!=="string"||notes.length>4000))return json(400,{error:"Informations du contrat invalides."});
 const old=await tx.$queryRaw<ContractRow[]>`SELECT "id","staffMemberId","contractNumber","contractType"::text AS "contractType","status"::text AS "status","startDate","endDate","renewalDate","signedAt","notes","createdAt","updatedAt" FROM public."StaffContract" WHERE "organizationId"=${ctx.organizationId}::uuid AND "id"=${id}::uuid FOR UPDATE`;
 if(!old.length)return json(404,{error:"Contrat introuvable."});
 const current=old[0],nextStart=start??String(current.startDate).slice(0,10),nextEnd=end===undefined?current.endDate===null?null:String(current.endDate).slice(0,10):end,nextRenew=renewal===undefined?current.renewalDate===null?null:String(current.renewalDate).slice(0,10):renewal;
 if(nextEnd!==null&&nextEnd<nextStart||nextRenew!==null&&nextRenew<nextStart)return json(400,{error:"Les dates de fin et de renouvellement doivent être postérieures au début du contrat."});
 const rows=await tx.$queryRaw<ContractRow[]>`
 UPDATE public."StaffContract" SET "contractNumber"=COALESCE(${number??null},"contractNumber"),"contractType"=COALESCE(${type??null}::public."StaffContractType","contractType"),"status"=COALESCE(${status??null}::public."StaffContractStatus","status"),"startDate"=COALESCE(${start??null}::date,"startDate"),"endDate"=CASE WHEN ${b.endDate!==undefined} THEN ${end??null}::date ELSE "endDate" END,"renewalDate"=CASE WHEN ${b.renewalDate!==undefined} THEN ${renewal??null}::date ELSE "renewalDate" END,"signedAt"=CASE WHEN ${b.signedAt!==undefined} THEN ${signed??null}::date ELSE "signedAt" END,"notes"=CASE WHEN ${b.notes!==undefined} THEN ${notes??null} ELSE "notes" END,"updatedByUserId"=${ctx.userId}::uuid,"updatedAt"=now()
 WHERE "organizationId"=${ctx.organizationId}::uuid AND "id"=${id}::uuid
 RETURNING "id","staffMemberId","contractNumber","contractType"::text AS "contractType","status"::text AS "status","startDate","endDate","renewalDate","signedAt","notes","createdAt","updatedAt"`;
 const c=rows[0],event=c.status!==current.status?"STATUS_CHANGED":"UPDATED";
 await tx.$queryRaw`INSERT INTO public."StaffContractHistory" ("id","organizationId","contractId","eventType","snapshot","actorUserId") VALUES (${randomUUID()}::uuid,${ctx.organizationId}::uuid,${id}::uuid,${event},${JSON.stringify(c)}::jsonb,${ctx.userId}::uuid) RETURNING "id"`;
 return json(200,{contract:c});
};}
function historyRoute():TenantRoute{return async(request,ctx,tx)=>{
 if(request.method!=="GET")return json(405,{error:"Méthode non autorisée."});
 const id=contractId(request);if(!id)return json(400,{error:"Identifiant invalide."});
 const rows=await tx.$queryRaw<Array<{id:string;eventType:string;snapshot:unknown;actorUserId:string;createdAt:Date|string}>>`SELECT h."id",h."eventType",h."snapshot",h."actorUserId",h."createdAt" FROM public."StaffContractHistory" h JOIN public."StaffContract" c ON c."organizationId"=h."organizationId" AND c."id"=h."contractId" WHERE h."organizationId"=${ctx.organizationId}::uuid AND h."id" IS NOT NULL AND h."contractId"=${id}::uuid ORDER BY h."createdAt" DESC LIMIT 100`;
 return json(200,{history:rows});
};}
export function createStaffContractHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 const protect=(permission:string,route:TenantRoute)=>createTenantContextMiddleware(auth,database,requirePermissions([permission],route));
 return {list:protect("staff.contract.read",listRoute()),create:protect("staff.contract.create",createRoute()),update:protect("staff.contract.update",updateRoute()),history:protect("staff.contract.read",historyRoute())};
}
