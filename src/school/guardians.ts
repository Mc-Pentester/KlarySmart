import { createHash, randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRequestContext, type TenantRoute, type TenantTransaction } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type Body = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Guardian = { id:string; firstName:string; lastName:string; phone:string|null; email:string|null; addressLine1:string|null; addressLine2:string|null; city:string|null; region:string|null; postalCode:string|null; countryCode:string|null; occupation:string|null; preferredLanguage:string|null; syncVersion:number; createdAt:Date|string; updatedAt:Date|string };
function json(status:number,body:unknown):Response{return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});}
function sameOrigin(request:Request):boolean{const origin=request.headers.get("Origin");try{return !!origin&&origin===new URL(origin).origin&&origin===new URL(request.url).origin;}catch{return false;}}
async function readBody(request:Request):Promise<Body|null>{if(!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type")??"")||!request.body)return null;try{const raw=await request.text();if(raw.length>8192)return null;const value:unknown=JSON.parse(raw);return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Body:null;}catch{return null;}}
function textField(value:unknown,max:number,required=false):string|null|undefined{if(value===undefined)return undefined;if(value===null||value==="")return required?undefined:null;if(typeof value!=="string")return undefined;const v=value.trim();if((required&&v.length===0)||v.length>max)return undefined;return v||null;}
function profile(body:Body,partial:boolean):Record<string,string|null>|null{
 const allowed=["firstName","lastName","phone","email","addressLine1","addressLine2","city","region","postalCode","countryCode","occupation","preferredLanguage"];
 if(Object.keys(body).length===0||Object.keys(body).some(k=>!allowed.includes(k)))return null;
 const limits:Record<string,number>={firstName:100,lastName:100,phone:30,email:254,addressLine1:160,addressLine2:160,city:100,region:100,postalCode:24,countryCode:2,occupation:120,preferredLanguage:16};
 const result:Record<string,string|null>={};
 for(const [key,max] of Object.entries(limits)){if(partial&&!Object.hasOwn(body,key))continue;if(!partial&&body[key]===undefined&&key!=="firstName"&&key!=="lastName"){result[key]=null;continue;}const value=textField(body[key],max,key==="firstName"||key==="lastName");if(value===undefined)return null;result[key]=value;}
 if(result.email&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)||result.email.length>254))return null;
 if(result.countryCode&& !/^[A-Za-z]{2}$/.test(result.countryCode))return null;
 if(result.countryCode)result.countryCode=result.countryCode.toUpperCase();
 if(result.preferredLanguage&&!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(result.preferredLanguage))return null;
 return result;
}
function guardianId(request:Request):string|null{const m=new URL(request.url).pathname.match(/\/guardians\/([0-9a-f-]{36})(?:\/students)?$/i);return m&&UUID.test(m[1])?m[1]:null;}
async function recordOnlineGuardianChange(
 tx:TenantTransaction,context:TenantRequestContext,entityType:"guardian"|"student_guardian",
 entityId:string,version:number,metadata:Record<string,unknown>,
):Promise<void>{
 const operationId=randomUUID(),idempotencyKey="online:"+randomUUID();
 const payload=JSON.stringify({entityType,entityId,version,metadata});
 const payloadHash=createHash("sha256").update(payload).digest("hex");
 await tx.$queryRaw`INSERT INTO public."SyncOperation"
 ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
 VALUES (${operationId}::uuid,${context.organizationId}::uuid,NULL,${idempotencyKey},${payloadHash},
 'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now(),now())`;
 await tx.$queryRaw`INSERT INTO public."SyncChange"
 ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
 VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${operationId}::uuid,${entityType},${entityId},${version},
 ${JSON.stringify(metadata)}::jsonb,now())`;
}

const listRoute:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="GET")return json(405,{error:"Méthode non autorisée."});
 const url=new URL(request.url),search=(url.searchParams.get("search")??"").trim().slice(0,100);
 const pageRaw=Number(url.searchParams.get("page")??"1"),limitRaw=Number(url.searchParams.get("limit")??"20");
 const page=Number.isInteger(pageRaw)?Math.max(1,Math.min(100000,pageRaw)):1,limit=Number.isInteger(limitRaw)?Math.max(1,Math.min(50,limitRaw)):20;
 const rows=await tx.$queryRaw<Array<Guardian&{studentCount:number;students:Array<{id:string;firstName:string;lastName:string;studentCode:string}>}>>`
 SELECT g."id",g."firstName",g."lastName",g."phone",g."email",g."addressLine1",g."addressLine2",g."city",g."region",g."postalCode",g."countryCode",g."occupation",g."preferredLanguage",g."syncVersion",g."createdAt",g."updatedAt",
 COUNT(DISTINCT sg."studentId")::int AS "studentCount",
 COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id',s."id",'firstName',s."firstName",'lastName',s."lastName",'studentCode',s."studentCode")) FILTER (WHERE s."id" IS NOT NULL),'[]'::jsonb) AS "students"
 FROM public."Guardian" g
 LEFT JOIN public."StudentGuardian" sg ON sg."organizationId"=g."organizationId" AND sg."guardianId"=g."id"
 LEFT JOIN public."Student" s ON s."organizationId"=sg."organizationId" AND s."id"=sg."studentId" AND s."deletedAt" IS NULL
 WHERE g."organizationId"=${context.organizationId}::uuid
 AND (${search}='' OR g."firstName" ILIKE '%'||${search}||'%' OR g."lastName" ILIKE '%'||${search}||'%' OR COALESCE(g."phone",'') ILIKE '%'||${search}||'%' OR COALESCE(g."email",'') ILIKE '%'||${search}||'%')
 GROUP BY g."id" ORDER BY g."lastName",g."firstName",g."id" LIMIT ${limit} OFFSET ${(page-1)*limit}`;
 const total=await tx.$queryRaw<Array<{count:number}>>`SELECT count(*)::int AS count FROM public."Guardian" g WHERE g."organizationId"=${context.organizationId}::uuid AND (${search}='' OR g."firstName" ILIKE '%'||${search}||'%' OR g."lastName" ILIKE '%'||${search}||'%' OR COALESCE(g."phone",'') ILIKE '%'||${search}||'%' OR COALESCE(g."email",'') ILIKE '%'||${search}||'%')`;
 return json(200,{guardians:rows,total:total[0]?.count??0,page,limit});
};
const createRoute:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
 const body=await readBody(request),values=body&&profile(body,false);if(!values)return json(400,{error:"Profil du responsable invalide."});
 const id=randomUUID(),columns=Object.keys(values);
 await tx.$queryRaw`INSERT INTO public."Guardian" ("id","organizationId","firstName","lastName","phone","email","addressLine1","addressLine2","city","region","postalCode","countryCode","occupation","preferredLanguage")
 VALUES (${id}::uuid,${context.organizationId}::uuid,${values.firstName},${values.lastName},${values.phone??null},${values.email??null},${values.addressLine1??null},${values.addressLine2??null},${values.city??null},${values.region??null},${values.postalCode??null},${values.countryCode??null},${values.occupation??null},${values.preferredLanguage??null})`;
 await recordOnlineGuardianChange(tx,context,"guardian",id,1,{guardian:{id,syncVersion:1}});
 await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'guardian.created','Guardian',${id},jsonb_build_object('fields',${columns}::text[]))`;
 return json(201,{guardian:{id,...values,syncVersion:1}});
};
const updateRoute:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="PATCH")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
 const id=guardianId(request),body=await readBody(request),values=body&&profile(body,true);if(!id||!values)return json(400,{error:"Identifiant ou profil invalide."});
 const current=await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM public."Guardian" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid`;
 if(!current.length)return json(404,{error:"Responsable introuvable."});
 const keys=Object.keys(values);
 const updated=await tx.$queryRaw<Array<{id:string;syncVersion:number}>>`UPDATE public."Guardian" SET
 "firstName"=COALESCE(${values.firstName??null},"firstName"),"lastName"=COALESCE(${values.lastName??null},"lastName"),
 "phone"=CASE WHEN ${Object.hasOwn(values,"phone")} THEN ${values.phone??null} ELSE "phone" END,
 "email"=CASE WHEN ${Object.hasOwn(values,"email")} THEN ${values.email??null} ELSE "email" END,
 "addressLine1"=CASE WHEN ${Object.hasOwn(values,"addressLine1")} THEN ${values.addressLine1??null} ELSE "addressLine1" END,
 "addressLine2"=CASE WHEN ${Object.hasOwn(values,"addressLine2")} THEN ${values.addressLine2??null} ELSE "addressLine2" END,
 "city"=CASE WHEN ${Object.hasOwn(values,"city")} THEN ${values.city??null} ELSE "city" END,
 "region"=CASE WHEN ${Object.hasOwn(values,"region")} THEN ${values.region??null} ELSE "region" END,
 "postalCode"=CASE WHEN ${Object.hasOwn(values,"postalCode")} THEN ${values.postalCode??null} ELSE "postalCode" END,
 "countryCode"=CASE WHEN ${Object.hasOwn(values,"countryCode")} THEN ${values.countryCode??null} ELSE "countryCode" END,
 "occupation"=CASE WHEN ${Object.hasOwn(values,"occupation")} THEN ${values.occupation??null} ELSE "occupation" END,
 "preferredLanguage"=CASE WHEN ${Object.hasOwn(values,"preferredLanguage")} THEN ${values.preferredLanguage??null} ELSE "preferredLanguage" END,"syncVersion"="syncVersion"+1,"updatedAt"=now()
 WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid RETURNING "id","syncVersion"`;
 if(!updated.length)return json(404,{error:"Responsable introuvable."});
 await recordOnlineGuardianChange(tx,context,"guardian",id,updated[0].syncVersion,{guardian:{id,syncVersion:updated[0].syncVersion}});
 await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'guardian.updated','Guardian',${id},jsonb_build_object('fields',${keys}::text[]))`;
 return json(200,{updated:true,id,syncVersion:updated[0].syncVersion});
};
const attachRoute:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
 const id=guardianId(request),body=await readBody(request);
 if(!id||!body||Object.keys(body).some(k=>!["studentId","relationship","isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact","emergencyPriority"].includes(k))||
 !UUID.test(String(body.studentId??""))||typeof body.relationship!=="string"||body.relationship.trim().length<1||body.relationship.trim().length>80||
 ["isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact"].some(k=>body[k]!==undefined&&typeof body[k]!=="boolean")||
 (body.emergencyPriority!==undefined&&body.emergencyPriority!==null&&(!Number.isInteger(body.emergencyPriority)||Number(body.emergencyPriority)<1||Number(body.emergencyPriority)>20))||
 (body.isEmergencyContact===true&&(!Number.isInteger(body.emergencyPriority)||Number(body.emergencyPriority)<1||Number(body.emergencyPriority)>20))||(body.isEmergencyContact!==true&&body.emergencyPriority!=null))return json(400,{error:"Informations de rattachement invalides."});
 const studentId=String(body.studentId);
 const exists=await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM public."Student" WHERE "id"=${studentId}::uuid AND "organizationId"=${context.organizationId}::uuid AND "deletedAt" IS NULL`;
 if(!exists.length)return json(404,{error:"Élève introuvable dans cet établissement."});
 const guardian=await tx.$queryRaw<Array<{id:string;syncVersion:number}>>`SELECT "id","syncVersion" FROM public."Guardian" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid`;
 if(!guardian.length)return json(404,{error:"Responsable introuvable."});
 await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${studentId}::text,0))`;
 const existing=await tx.$queryRaw<Array<{guardianId:string}>>`SELECT "guardianId" FROM public."StudentGuardian" WHERE "organizationId"=${context.organizationId}::uuid AND "studentId"=${studentId}::uuid AND "guardianId"=${id}::uuid`;
 if(existing.length)return json(409,{error:"Ce responsable est déjà rattaché à cet élève."});
 if(body.isPrimary===true){
  const displaced=await tx.$queryRaw<Array<{studentId:string;guardianId:string;syncVersion:number}>>`UPDATE public."StudentGuardian" SET "isPrimary"=false,"syncVersion"="syncVersion"+1,"updatedAt"=now() WHERE "organizationId"=${context.organizationId}::uuid AND "studentId"=${studentId}::uuid AND "isPrimary"=true RETURNING "studentId","guardianId","syncVersion"`;
  for(const link of displaced)await recordOnlineGuardianChange(tx,context,"student_guardian",link.studentId+":"+link.guardianId,link.syncVersion,{studentGuardian:{studentId:link.studentId,guardianId:link.guardianId,syncVersion:link.syncVersion}});
 }
 const inserted=await tx.$queryRaw<Array<{guardianId:string;syncVersion:number}>>`INSERT INTO public."StudentGuardian" ("organizationId","studentId","guardianId","relationship","isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact","emergencyPriority")
 VALUES (${context.organizationId}::uuid,${studentId}::uuid,${id}::uuid,${body.relationship.trim()},${body.isPrimary===true},${body.isLegalGuardian===true},${body.hasCustody===true},${body.canPickup===true},${body.isEmergencyContact===true},${body.emergencyPriority??null})
 ON CONFLICT ("organizationId","studentId","guardianId") DO NOTHING RETURNING "guardianId","syncVersion"`;
 if(!inserted.length)return json(409,{error:"Ce responsable est déjà rattaché à cet élève."});
 await recordOnlineGuardianChange(tx,context,"guardian",id,guardian[0].syncVersion,{guardian:{id,syncVersion:guardian[0].syncVersion}});
 await recordOnlineGuardianChange(tx,context,"student_guardian",studentId+":"+id,inserted[0].syncVersion,{studentGuardian:{studentId,guardianId:id,syncVersion:inserted[0].syncVersion}});
 await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'guardian.student_linked','Guardian',${id},jsonb_build_object('studentId',${studentId},'isLegalGuardian',${body.isLegalGuardian===true},'hasCustody',${body.hasCustody===true},'canPickup',${body.canPickup===true},'isEmergencyContact',${body.isEmergencyContact===true}))`;
 return json(201,{linked:true,guardianId:id,studentId});
};

const detachRoute:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="DELETE")return json(405,{error:"Méthode non autorisée."});
 if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
 const match=new URL(request.url).pathname.match(/\\/guardians\\/([0-9a-f-]{36})\\/students\\/([0-9a-f-]{36})\\/?$/i);
 const guardianIdValue=match&&UUID.test(match[1])?match[1]:null;
 const studentId=match&&UUID.test(match[2])?match[2]:null;
 if(!guardianIdValue||!studentId)return json(400,{error:"Identifiants de rattachement invalides."});
 await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${studentId}::text,0))`;
 const link=await tx.$queryRaw<Array<{syncVersion:number}>>`SELECT link."syncVersion"
  FROM public."StudentGuardian" link
  INNER JOIN public."Student" student ON student."organizationId"=link."organizationId" AND student."id"=link."studentId" AND student."deletedAt" IS NULL
  WHERE link."organizationId"=${context.organizationId}::uuid AND link."studentId"=${studentId}::uuid AND link."guardianId"=${guardianIdValue}::uuid
  FOR UPDATE`;
 if(!link.length)return json(404,{error:"Rattachement responsable-élève introuvable."});
 const entityId=studentId+":"+guardianIdValue;
 const version=link[0].syncVersion+1;
 const deleted=await tx.$queryRaw<Array<{studentId:string;guardianId:string}>>`DELETE FROM public."StudentGuardian"
  WHERE "organizationId"=${context.organizationId}::uuid AND "studentId"=${studentId}::uuid AND "guardianId"=${guardianIdValue}::uuid
  RETURNING "studentId","guardianId"`;
 if(!deleted.length)return json(409,{error:"Le rattachement a changé. Rechargez les données."});
 const deletedAt=new Date().toISOString();
 await recordOnlineGuardianChange(tx,context,"student_guardian",entityId,version,{
  studentGuardian:{studentId,guardianId:guardianIdValue,syncVersion:version,deleted:true},
  tombstone:{id:entityId,version,deletedAt},
 });
 await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
  VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'guardian.student_unlinked','Guardian',${guardianIdValue},jsonb_build_object('studentId',${studentId}))`;
 return json(200,{unlinked:true,guardianId:guardianIdValue,studentId,tombstoneVersion:version});
};

export function createGuardianRegistryHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 const protect=(permissions:string[],route:TenantRoute)=>createTenantContextMiddleware(auth,database,requirePermissions(permissions,route));
 return {list:protect(["guardian.read"],listRoute),create:protect(["guardian.create"],createRoute),update:protect(["guardian.update"],updateRoute),attach:protect(["guardian.update"],attachRoute),detach:protect(["guardian.update"],detachRoute)};
}
