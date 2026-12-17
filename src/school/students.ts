import { createHash, randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute, type TenantTransaction } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type JsonObject = Record<string, unknown>;
type StudentRow = {
  id: string; admissionNumber: string; firstName: string; lastName: string;
  dateOfBirth: Date | string | null; status: string; campusId: string | null;
  campusName: string | null; syncVersion: number; createdAt: Date | string; updatedAt: Date | string;
};
type GuardianRow = {
  id: string; firstName: string; lastName: string; phone: string | null;
  email: string | null; relationship: string; isPrimary: boolean; isLegalGuardian:boolean; hasCustody:boolean; canPickup:boolean; isEmergencyContact:boolean; emergencyPriority:number|null;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(status: number, body: unknown, extra: Record<string,string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer", ...extra,
  }});
}
async function readJson(request: Request): Promise<JsonObject | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("Content-Type") ?? "") || !request.body) return null;
  const reader=request.body.getReader(); const chunks:Uint8Array[]=[]; let total=0;
  try {
    while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
      if(total>8192){await reader.cancel();return null;}chunks.push(value);}
  } catch { return null; } finally { reader.releaseLock(); }
  try { const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    const value:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as JsonObject:null;
  } catch { return null; }
}
function sameOrigin(request:Request):boolean {
  const origin=request.headers.get("Origin");if(!origin)return false;
  try{return origin===new URL(request.url).origin;}catch{return false;}
}
function pathId(request:Request, suffix=""):string|null {
  const path=new URL(request.url).pathname;
  const match=path.match(new RegExp("/students/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})"+suffix+"$","i"));
  return match?.[1]??null;
}
function validDate(value:unknown):string|null|undefined {
  if(value===null||value==="")return null;
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return undefined;
  const date=new Date(value+"T00:00:00.000Z");
  return Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==value||date.getTime()>Date.now()?undefined:value;
}
async function recordOnlineStudentChange(tx: TenantTransaction, context: import("../auth/tenant-context.js").TenantRequestContext, student: StudentRow, deleted = false): Promise<void> {
  const operationId = randomUUID();
  const idempotencyKey = "online:" + randomUUID();
  const payloadHash = createHash("sha256").update(JSON.stringify({ id: student.id, admissionNumber: student.admissionNumber, firstName: student.firstName, lastName: student.lastName, dateOfBirth: student.dateOfBirth, campusId: student.campusId, status: student.status, syncVersion: student.syncVersion, deleted })).digest("hex");
  await tx.$queryRaw`
    INSERT INTO public."SyncOperation"
      ("id", "organizationId", "deviceId", "idempotencyKey", "payloadHash", "operationType", "status", "receivedAt", "completedAt")
    VALUES (${operationId}::uuid, ${context.organizationId}::uuid, NULL, ${idempotencyKey}, ${payloadHash},
      'PUSH'::"SyncOperationType", 'COMPLETED'::"SyncOperationStatus", now(), now())
  `;
  if (deleted) {
    await tx.$queryRaw`
      INSERT INTO public."SyncChange"
        ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata", "createdAt")
      VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${operationId}::uuid, 'student', ${student.id}, ${student.syncVersion},
        jsonb_build_object('tombstone', jsonb_build_object('id', ${student.id}::uuid, 'version', ${student.syncVersion}::integer, 'deletedAt', now())), now())
    `;
  } else {
    await tx.$queryRaw`
      INSERT INTO public."SyncChange"
        ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata", "createdAt")
      VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${operationId}::uuid, 'student', ${student.id}, ${student.syncVersion},
        jsonb_build_object('student', jsonb_build_object('id', ${student.id}::uuid, 'admissionNumber', ${student.admissionNumber}::text,
          'firstName', ${student.firstName}::text, 'lastName', ${student.lastName}::text, 'dateOfBirth', ${student.dateOfBirth}::date,
          'campusId', ${student.campusId}::uuid, 'status', ${student.status}::text, 'syncVersion', ${student.syncVersion}::integer)), now())
    `;
  }
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent" ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
    VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid,
      ${deleted ? "student.deleted" : "student.changed"}, 'Student', ${student.id},
      jsonb_build_object('syncOperationId', ${operationId}::uuid, 'syncVersion', ${student.syncVersion}::integer))
  `;
}

function listStudentsRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="GET")return json(405,{error:"Méthode non autorisée."},{Allow:"GET"});
  const url=new URL(request.url);const search=(url.searchParams.get("search")??"").trim().slice(0,100);
  const campusId=url.searchParams.get("campusId")||null;const status=url.searchParams.get("status")||null;
  const pageRaw=Number(url.searchParams.get("page")??"1");const page=Number.isInteger(pageRaw)?Math.min(100000,Math.max(1,pageRaw)):1;
  const limitRaw=Number(url.searchParams.get("limit")??"20");const limit=Number.isInteger(limitRaw)?Math.min(50,Math.max(1,limitRaw)):20;
  if(campusId!==null&&!UUID.test(campusId))return json(400,{error:"Campus invalide."});
  if(status!==null&&!["ACTIVE","WITHDRAWN","GRADUATED","ARCHIVED"].includes(status))return json(400,{error:"Statut invalide."});
  const rows=await tx.$queryRaw<StudentRow[]> `
   SELECT s."id",s."admissionNumber",s."firstName",s."lastName",s."dateOfBirth",
          s."status"::text AS "status",s."campusId",s."syncVersion",c."name" AS "campusName",s."createdAt",s."updatedAt"
   FROM public."Student" s
   LEFT JOIN public."Campus" c ON c."organizationId"=s."organizationId" AND c."id"=s."campusId"
   WHERE s."organizationId"=${context.organizationId}::uuid AND s."deletedAt" IS NULL
     AND (${search}='' OR s."admissionNumber" ILIKE '%'||${search}||'%' OR s."firstName" ILIKE '%'||${search}||'%' OR s."lastName" ILIKE '%'||${search}||'%')
     AND (${campusId}::uuid IS NULL OR s."campusId"=${campusId}::uuid)
     AND (${status}::text IS NULL OR s."status"::text=${status})
   ORDER BY s."lastName" ASC,s."firstName" ASC,s."admissionNumber" ASC
   LIMIT ${limit} OFFSET ${(page-1)*limit}
  `;
  const totals=await tx.$queryRaw<Array<{count:number}>>`
   SELECT count(*)::int AS "count" FROM public."Student" s
   WHERE s."organizationId"=${context.organizationId}::uuid AND s."deletedAt" IS NULL
     AND (${search}='' OR s."admissionNumber" ILIKE '%'||${search}||'%' OR s."firstName" ILIKE '%'||${search}||'%' OR s."lastName" ILIKE '%'||${search}||'%')
     AND (${campusId}::uuid IS NULL OR s."campusId"=${campusId}::uuid)
     AND (${status}::text IS NULL OR s."status"::text=${status})
  `;
  return json(200,{students:rows,total:totals[0]?.count??0,page,limit});
 };
}
function createStudentRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="POST")return json(405,{error:"Méthode non autorisée."},{Allow:"POST"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const body=await readJson(request);
  if(!body||Object.keys(body).some(k=>!["admissionNumber","firstName","lastName","dateOfBirth","campusId"].includes(k))||
    !["admissionNumber","firstName","lastName"].every(k=>Object.hasOwn(body,k)))return json(400,{error:"Corps JSON invalide."});
  const admissionNumber=typeof body.admissionNumber==="string"?body.admissionNumber.trim().toUpperCase():"";
  const firstName=typeof body.firstName==="string"?body.firstName.trim():"";
  const lastName=typeof body.lastName==="string"?body.lastName.trim():"";
  const dateOfBirth=body.dateOfBirth===undefined?null:validDate(body.dateOfBirth);
  const campusId=body.campusId===undefined||body.campusId===""?null:body.campusId;
  if(!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(admissionNumber)||firstName.length<1||firstName.length>100||
     lastName.length<1||lastName.length>100||dateOfBirth===undefined||
     (campusId!==null&&(typeof campusId!=="string"||!UUID.test(campusId))))return json(400,{error:"Informations de l’élève invalides."});
  const rows=await tx.$queryRaw<StudentRow[]> `
   INSERT INTO public."Student" ("id","organizationId","campusId","admissionNumber","firstName","lastName","dateOfBirth")
   VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${campusId}::uuid,${admissionNumber},${firstName},${lastName},${dateOfBirth}::date)
   ON CONFLICT ("organizationId","admissionNumber") DO NOTHING
   RETURNING "id","admissionNumber","firstName","lastName","dateOfBirth","status"::text AS "status","campusId","syncVersion","createdAt","updatedAt"
  `;
  if(!rows.length)return json(409,{error:"Ce numéro d’admission est déjà utilisé dans cet établissement."});
  await recordOnlineStudentChange(tx, context, rows[0]);
  return json(201,{student:rows[0]});
 };
}
function updateStudentRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="PATCH")return json(405,{error:"Méthode non autorisée."},{Allow:"PATCH"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const id=pathId(request);if(!id)return json(400,{error:"Identifiant d’élève invalide."});
  const body=await readJson(request);const allowed=["firstName","lastName","dateOfBirth","campusId"];
  if(!body||Object.keys(body).length===0||Object.keys(body).some(k=>!allowed.includes(k)))return json(400,{error:"Corps JSON invalide."});
  const firstName=body.firstName===undefined?null:typeof body.firstName==="string"?body.firstName.trim():"";
  const lastName=body.lastName===undefined?null:typeof body.lastName==="string"?body.lastName.trim():"";
  const dob=body.dateOfBirth===undefined?undefined:validDate(body.dateOfBirth);
  const campusId=body.campusId===undefined?undefined:body.campusId===""||body.campusId===null?null:body.campusId;
  if(firstName===""||(firstName!==null&&firstName!==undefined&&firstName.length>100)||
     lastName===""||(lastName!==null&&lastName!==undefined&&lastName.length>100)||
     dob===undefined&&body.dateOfBirth!==undefined||
     (campusId!==undefined&&campusId!==null&&(typeof campusId!=="string"||!UUID.test(campusId))))return json(400,{error:"Informations de l’élève invalides."});
  const rows=await tx.$queryRaw<StudentRow[]> `
   UPDATE public."Student" SET
    "firstName"=COALESCE(${firstName}, "firstName"),
    "lastName"=COALESCE(${lastName}, "lastName"),
    "dateOfBirth"=CASE WHEN ${body.dateOfBirth!==undefined} THEN ${dob??null}::date ELSE "dateOfBirth" END,
    "campusId"=CASE WHEN ${body.campusId!==undefined} THEN ${campusId}::uuid ELSE "campusId" END,
    "syncVersion"="syncVersion"+1, "updatedAt"=now()
   WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid AND "deletedAt" IS NULL
   RETURNING "id","admissionNumber","firstName","lastName","dateOfBirth","status"::text AS "status","campusId","syncVersion","createdAt","updatedAt"
  `;
  if(!rows.length)return json(404,{error:"Élève introuvable."});
  await recordOnlineStudentChange(tx, context, rows[0]);
  return json(200,{student:rows[0]});
 };
}
function deleteStudentRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="DELETE")return json(405,{error:"Méthode non autorisée."},{Allow:"DELETE"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const id=pathId(request);if(!id)return json(400,{error:"Identifiant d’élève invalide."});
  const rows=await tx.$queryRaw<StudentRow[]> `
   UPDATE public."Student" SET "deletedAt"=now(), "syncVersion"="syncVersion"+1, "updatedAt"=now()
   WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid AND "deletedAt" IS NULL
   RETURNING "id","admissionNumber","firstName","lastName","dateOfBirth","status"::text AS "status","campusId","syncVersion","createdAt","updatedAt"
  `;
  if(!rows.length)return json(404,{error:"Élève introuvable."});
  await recordOnlineStudentChange(tx, context, rows[0], true);
  return json(200,{deleted:true,id:rows[0].id,syncVersion:rows[0].syncVersion});
 };
}

function listGuardiansRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="GET")return json(405,{error:"Méthode non autorisée."},{Allow:"GET"});
  const id=pathId(request,"/guardians");if(!id)return json(400,{error:"Identifiant d’élève invalide."});
  const rows=await tx.$queryRaw<GuardianRow[]> `
   SELECT g."id",g."firstName",g."lastName",g."phone",g."email",sg."relationship",sg."isPrimary",sg."isLegalGuardian",sg."hasCustody",sg."canPickup",sg."isEmergencyContact",sg."emergencyPriority"
   FROM public."StudentGuardian" sg JOIN public."Guardian" g
    ON g."organizationId"=sg."organizationId" AND g."id"=sg."guardianId"
   WHERE sg."organizationId"=${context.organizationId}::uuid AND sg."studentId"=${id}::uuid
     AND EXISTS (SELECT 1 FROM public."Student" s WHERE s."organizationId"=sg."organizationId" AND s."id"=sg."studentId" AND s."deletedAt" IS NULL)
   ORDER BY sg."isPrimary" DESC,g."lastName",g."firstName"
  `;
  return json(200,{guardians:rows});
 };
}
function createGuardianRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="POST")return json(405,{error:"Méthode non autorisée."},{Allow:"POST"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const id=pathId(request,"/guardians");if(!id)return json(400,{error:"Identifiant d’élève invalide."});
  const body=await readJson(request);
  const keys=["firstName","lastName","relationship","phone","email","isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact","emergencyPriority"];
  if(!body||Object.keys(body).some(k=>!keys.includes(k))||
    !["firstName","lastName","relationship"].every(k=>Object.hasOwn(body,k)))return json(400,{error:"Corps JSON invalide."});
  const firstName=typeof body.firstName==="string"?body.firstName.trim():"";
  const lastName=typeof body.lastName==="string"?body.lastName.trim():"";
  const relationship=typeof body.relationship==="string"?body.relationship.trim():"";
  const phone=body.phone===undefined||body.phone===""?null:typeof body.phone==="string"?body.phone.trim():undefined;
  const email=body.email===undefined||body.email===""?null:typeof body.email==="string"?body.email.trim().toLowerCase():undefined;
  const isPrimary=body.isPrimary===true;
  const flags=["isLegalGuardian","hasCustody","canPickup","isEmergencyContact"];
  if(flags.some(k=>body[k]!==undefined&&typeof body[k]!=="boolean")||(body.emergencyPriority!==undefined&&body.emergencyPriority!==null&&(!Number.isInteger(body.emergencyPriority)||Number(body.emergencyPriority)<1||Number(body.emergencyPriority)>20))||(body.isEmergencyContact===true&&(!Number.isInteger(body.emergencyPriority)||Number(body.emergencyPriority)<1||Number(body.emergencyPriority)>20))||(body.isEmergencyContact!==true&&body.emergencyPriority!=null))return json(400,{error:"Autorisations du responsable invalides."});
  if(firstName.length<1||firstName.length>100||lastName.length<1||lastName.length>100||
    relationship.length<1||relationship.length>40||phone===undefined||(phone!==null&&(phone.length<3||phone.length>30))||
    email===undefined||(email!==null&&(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))))return json(400,{error:"Coordonnées du responsable invalides."});
  const student=await tx.$queryRaw<Array<{id:string}>>`
   SELECT "id" FROM public."Student" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid AND "deletedAt" IS NULL
  `;
  if(!student.length)return json(404,{error:"Élève introuvable."});
  // Serialize guardian-primary changes per student. The transaction lock prevents two
  // concurrent requests from leaving multiple primary guardians for the same student.
  await tx.$queryRaw`
   SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${id}::text, 0))) AS advisory_lock
  `;
  if(isPrimary){
   await tx.$queryRaw`
    UPDATE public."StudentGuardian" SET "isPrimary"=false
    WHERE "organizationId"=${context.organizationId}::uuid AND "studentId"=${id}::uuid AND "isPrimary"=true
   `;
  }
  const guardianId=randomUUID();
  await tx.$queryRaw`
   INSERT INTO public."Guardian" ("id","organizationId","firstName","lastName","phone","email")
   VALUES (${guardianId}::uuid,${context.organizationId}::uuid,${firstName},${lastName},${phone},${email})
  `;
  await tx.$queryRaw`
   INSERT INTO public."StudentGuardian" ("organizationId","studentId","guardianId","relationship","isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact","emergencyPriority")
   VALUES (${context.organizationId}::uuid,${id}::uuid,${guardianId}::uuid,${relationship},${isPrimary},${body.isLegalGuardian===true},${body.hasCustody===true},${body.canPickup===true},${body.isEmergencyContact===true},${body.emergencyPriority??null})
  `;
  await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,${"student.guardian.attached"},${"StudentGuardian"},${guardianId},jsonb_build_object(${"studentId"},${id}::uuid))`;
  return json(201,{guardian:{id:guardianId,firstName,lastName,phone,email,relationship,isPrimary,isLegalGuardian:body.isLegalGuardian===true,hasCustody:body.hasCustody===true,canPickup:body.canPickup===true,isEmergencyContact:body.isEmergencyContact===true,emergencyPriority:body.emergencyPriority??null}});
 };
}


function guardianPathIds(request:Request):{studentId:string;guardianId:string}|null {
 const match=new URL(request.url).pathname.match(/\/students\/([0-9a-f-]{36})\/guardians\/([0-9a-f-]{36})$/i);
 if(!match||!UUID.test(match[1])||!UUID.test(match[2]))return null;
 return {studentId:match[1],guardianId:match[2]};
}
function updateGuardianRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="PATCH")return json(405,{error:"Méthode non autorisée."},{Allow:"PATCH"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const ids=guardianPathIds(request);if(!ids)return json(400,{error:"Identifiants du responsable invalides."});
  const body=await readJson(request);const allowed=["relationship","isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact","emergencyPriority"];
  if(!body||Object.keys(body).length===0||Object.keys(body).some(k=>!allowed.includes(k)))return json(400,{error:"Autorisations du responsable invalides."});
  const relationship=body.relationship===undefined?undefined:typeof body.relationship==="string"?body.relationship.trim():"";
  const flags=["isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact"];
  if((relationship!==undefined&&(relationship.length<1||relationship.length>80))||flags.some(k=>body[k]!==undefined&&typeof body[k]!=="boolean")||(body.emergencyPriority!==undefined&&body.emergencyPriority!==null&&(!Number.isInteger(body.emergencyPriority)||Number(body.emergencyPriority)<1||Number(body.emergencyPriority)>20))||(body.isEmergencyContact===true&&(!Number.isInteger(body.emergencyPriority)||Number(body.emergencyPriority)<1||Number(body.emergencyPriority)>20))||(body.isEmergencyContact===false&&body.emergencyPriority!=null))return json(400,{error:"Autorisations du responsable invalides."});
  const exists=await tx.$queryRaw<Array<{id:string}>>`SELECT sg."guardianId" AS "id" FROM public."StudentGuardian" sg JOIN public."Student" s ON s."organizationId"=sg."organizationId" AND s."id"=sg."studentId" WHERE sg."organizationId"=${context.organizationId}::uuid AND sg."studentId"=${ids.studentId}::uuid AND sg."guardianId"=${ids.guardianId}::uuid AND s."deletedAt" IS NULL`;
  if(!exists.length)return json(404,{error:"Responsable introuvable dans ce dossier."});
  await tx.$queryRaw<Array<{ locked: number }>>`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${ids.studentId}::text,0))) AS advisory_lock`;
  if(body.isPrimary===true)await tx.$queryRaw`UPDATE public."StudentGuardian" SET "isPrimary"=false WHERE "organizationId"=${context.organizationId}::uuid AND "studentId"=${ids.studentId}::uuid AND "isPrimary"=true`;
  const rows=await tx.$queryRaw<Array<{relationship:string;isPrimary:boolean;isLegalGuardian:boolean;hasCustody:boolean;canPickup:boolean;isEmergencyContact:boolean;emergencyPriority:number|null}>>`UPDATE public."StudentGuardian" SET "relationship"=CASE WHEN ${body.relationship!==undefined} THEN ${relationship??null} ELSE "relationship" END,"isPrimary"=CASE WHEN ${body.isPrimary!==undefined} THEN ${body.isPrimary===true} ELSE "isPrimary" END,"isLegalGuardian"=CASE WHEN ${body.isLegalGuardian!==undefined} THEN ${body.isLegalGuardian===true} ELSE "isLegalGuardian" END,"hasCustody"=CASE WHEN ${body.hasCustody!==undefined} THEN ${body.hasCustody===true} ELSE "hasCustody" END,"canPickup"=CASE WHEN ${body.canPickup!==undefined} THEN ${body.canPickup===true} ELSE "canPickup" END,"isEmergencyContact"=CASE WHEN ${body.isEmergencyContact!==undefined} THEN ${body.isEmergencyContact===true} ELSE "isEmergencyContact" END,"emergencyPriority"=CASE WHEN ${body.isEmergencyContact===false} THEN NULL WHEN ${body.emergencyPriority!==undefined} THEN ${body.emergencyPriority} ELSE "emergencyPriority" END WHERE "organizationId"=${context.organizationId}::uuid AND "studentId"=${ids.studentId}::uuid AND "guardianId"=${ids.guardianId}::uuid RETURNING "relationship","isPrimary","isLegalGuardian","hasCustody","canPickup","isEmergencyContact","emergencyPriority"`;
  if(!rows.length)return json(404,{error:"Lien avec l’élève introuvable."});
  await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,${"student.guardian.authorizations.updated"},${"StudentGuardian"},${ids.guardianId},jsonb_build_object(${"studentId"},${ids.studentId}::uuid,${"fields"},${Object.keys(body)}::text[]))`;
  return json(200,{guardian:{id:ids.guardianId,...rows[0]}});
 };
}
function removeGuardianRoute():TenantRoute {
 return async(request,context,tx)=>{
  if(request.method!=="DELETE")return json(405,{error:"Méthode non autorisée."},{Allow:"DELETE"});
  if(!sameOrigin(request))return json(403,{error:"Origine non autorisée."});
  const ids=guardianPathIds(request);if(!ids)return json(400,{error:"Identifiants du responsable invalides."});
  await tx.$queryRaw<Array<{ locked: number }>>`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${ids.studentId}::text, 0))) AS advisory_lock`;
  const removed=await tx.$queryRaw<Array<{guardianId:string}>>`
   DELETE FROM public."StudentGuardian"
   WHERE "organizationId"=${context.organizationId}::uuid AND "studentId"=${ids.studentId}::uuid AND "guardianId"=${ids.guardianId}::uuid
    AND EXISTS (SELECT 1 FROM public."Student" s WHERE s."organizationId"=${context.organizationId}::uuid
     AND s."id"=${ids.studentId}::uuid AND s."deletedAt" IS NULL)
   RETURNING "guardianId"
  `;
  if(!removed.length)return json(404,{error:"Responsable introuvable dans ce dossier."});
  await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,${"student.guardian.detached"},${"StudentGuardian"},${ids.guardianId},jsonb_build_object(${"studentId"},${ids.studentId}::uuid))`;
  return json(200,{removed:true,guardianId:ids.guardianId});
 };
}

/** All student/guardian routes authenticate, set tenant RLS context and authorize in one transaction. */
export function createStudentRouteHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 const protect=(permissions:string[],route:TenantRoute)=>createTenantContextMiddleware(auth,database,requirePermissions(permissions,route));
 return {
  list:protect(["student.read"],listStudentsRoute()),
  create:protect(["student.create"],createStudentRoute()),
  update:protect(["student.update"],updateStudentRoute()),
  delete:protect(["student.archive"],deleteStudentRoute()),
  listGuardians:protect(["guardian.read"],listGuardiansRoute()),
  createGuardian:protect(["guardian.create"],createGuardianRoute()),
  updateGuardian:protect(["guardian.update"],updateGuardianRoute()),
  removeGuardian:protect(["guardian.update"],removeGuardianRoute()),
 };
}
