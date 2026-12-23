import { createHash, randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute, type TenantTransaction } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";
import { recordCatalogChange } from "../sync/catalog-journal.js";
import { recordEnrollmentChange, type EnrollmentSyncRow } from "../sync/enrollment-journal.js";

type Obj=Record<string,unknown>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validEducationClassification(stage:string,grade:string):boolean{return stage.trim().length>0&&stage.trim().length<=30&&grade.trim().length>0&&grade.trim().length<=40;}
function json(status:number,body:unknown):Response{return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});}
async function body(request:Request):Promise<Obj|null>{
 if(!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("Content-Type")??"")||!request.body)return null;
 const reader=request.body.getReader();const chunks:Uint8Array[]=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>8192){await reader.cancel();return null;}chunks.push(value);}}
 catch{return null;}finally{reader.releaseLock();}
 try{const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}const parsed:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));return parsed!==null&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed as Obj:null;}catch{return null;}
}
function sameOrigin(r:Request){const o=r.headers.get("Origin");try{return !!o&&o===new URL(r.url).origin;}catch{return false;}}
function validDate(v:unknown):v is string {if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+"T00:00:00Z");return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v;}
function idFrom(r:Request,segment:string):string|null{const m=new URL(r.url).pathname.match(new RegExp("/"+segment+"/("+UUID.source.slice(1,-1)+")$","i"));return m?.[1]??null;}

type AcademicYearSyncRow = { id: string; name: string; startsOn: Date | string; endsOn: Date | string; status: string; syncVersion: number; createdAt: Date | string; updatedAt: Date | string };

async function recordAcademicYearChange(tx: TenantTransaction, organizationId: string, year: AcademicYearSyncRow): Promise<void> {
 const operationId = randomUUID();
 const idempotencyKey = randomUUID();
 const payloadHash = createHash("sha256").update(JSON.stringify({ id: year.id, name: year.name, startsOn: year.startsOn, endsOn: year.endsOn, status: year.status, syncVersion: year.syncVersion })).digest("hex");
 await tx.$executeRaw!`
  INSERT INTO public."SyncOperation" ("id","organizationId","deviceId","idempotencyKey","payloadHash","operationType","status","receivedAt","completedAt")
  VALUES (${operationId}::uuid,${organizationId}::uuid,NULL,${idempotencyKey},${payloadHash},'PUSH'::"SyncOperationType",'COMPLETED'::"SyncOperationStatus",now(),now())
 `;
 await tx.$executeRaw!`
  INSERT INTO public."SyncChange" ("id","organizationId","operationId","entityType","entityId","changeVersion","metadata","createdAt")
  VALUES (${randomUUID()}::uuid,${organizationId}::uuid,${operationId}::uuid,'academic_year',${year.id}::uuid,${year.syncVersion}::integer,
   jsonb_build_object('academicYear',jsonb_build_object('id',${year.id}::uuid,'name',${year.name}::text,
    'startsOn',${(year.startsOn instanceof Date ? year.startsOn.toISOString().slice(0,10) : String(year.startsOn).slice(0,10))}::text,
    'endsOn',${(year.endsOn instanceof Date ? year.endsOn.toISOString().slice(0,10) : String(year.endsOn).slice(0,10))}::text,
    'status',${year.status}::text,'syncVersion',${year.syncVersion}::integer,
    'createdAt',${(year.createdAt instanceof Date ? year.createdAt.toISOString() : year.createdAt)}::text,
    'updatedAt',${(year.updatedAt instanceof Date ? year.updatedAt.toISOString() : year.updatedAt)}::text)),now())
 `;
}
const listYears:TenantRoute=async(_r,c,tx)=>{const rows=await tx.$queryRaw<unknown[]> `
 SELECT "id","name","startsOn","endsOn","status"::text AS "status","syncVersion","createdAt","updatedAt"
 FROM public."AcademicYear" WHERE "organizationId"=${c.organizationId}::uuid AND "deletedAt" IS NULL
 ORDER BY "startsOn" DESC,"name" DESC`;return json(200,{academicYears:rows});};
const createYear:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await body(r);if(!b||Object.keys(b).sort().join(",")!=="endsOn,name,startsOn"||typeof b.name!=="string"||!validDate(b.startsOn)||!validDate(b.endsOn))return json(400,{error:"Année scolaire invalide."});
 const name=b.name.trim();if(name.length<1||name.length>40||b.startsOn>=b.endsOn)return json(400,{error:"Nom ou période scolaire invalide."});
 const rows=await tx.$queryRaw<unknown[]> `
 INSERT INTO public."AcademicYear" ("id","organizationId","name","startsOn","endsOn","status")
 VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${name},${b.startsOn}::date,${b.endsOn}::date,'PLANNED')
 ON CONFLICT ("organizationId","name") DO NOTHING
 RETURNING "id","name","startsOn","endsOn","status"::text AS "status","syncVersion","createdAt","updatedAt"`;
 if(!rows.length)return json(409,{error:"Cette année scolaire existe déjà."});
 await recordAcademicYearChange(tx,c.organizationId,rows[0] as AcademicYearSyncRow);
 return json(201,{academicYear:rows[0]});
};
const closeYear:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="PATCH")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const id=idFrom(r,"academic-years");if(!id)return json(400,{error:"Identifiant invalide."});
 const b=await body(r);if(!b||Object.keys(b).length!==1||!(b.status==="CLOSED"||b.status==="ACTIVE"))return json(400,{error:"Statut d'année scolaire invalide."});
 if(b.status==="ACTIVE"){
  // Serialize activations per organization so concurrent requests cannot race the partial unique index.
  await tx.$queryRaw<unknown[]> `SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${c.organizationId}, 0))) AS advisory_lock`;
  const target=await tx.$queryRaw<Array<{id:string;status:string}>> `SELECT "id","status"::text AS "status" FROM public."AcademicYear" WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid FOR UPDATE`;
  if(!target.length)return json(404,{error:"Année scolaire introuvable."});
  if(target[0].status==="ACTIVE")return json(200,{academicYear:target[0]});
  if(target[0].status!=="PLANNED")return json(409,{error:"Seule une année planifiée peut être activée."});
  const previous=await tx.$queryRaw<AcademicYearSyncRow[]> `UPDATE public."AcademicYear"
   SET "status"='CLOSED',"syncVersion"="syncVersion"+1,"updatedAt"=now()
   WHERE "organizationId"=${c.organizationId}::uuid AND "status"='ACTIVE' AND "deletedAt" IS NULL
   RETURNING "id","name","startsOn","endsOn","status"::text AS "status","syncVersion","createdAt","updatedAt"`;
  for(const year of previous)await recordAcademicYearChange(tx,c.organizationId,year);
  const activated=await tx.$queryRaw<AcademicYearSyncRow[]> `UPDATE public."AcademicYear"
   SET "status"='ACTIVE',"syncVersion"="syncVersion"+1,"updatedAt"=now()
   WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid AND "status"='PLANNED' AND "deletedAt" IS NULL
   RETURNING "id","name","startsOn","endsOn","status"::text AS "status","syncVersion","createdAt","updatedAt"`;
  if(!activated.length)return json(409,{error:"Activation impossible; rechargez les années scolaires."});
  await recordAcademicYearChange(tx,c.organizationId,activated[0]);
  return json(200,{academicYear:activated[0]});
 }
 const rows=await tx.$queryRaw<AcademicYearSyncRow[]> `UPDATE public."AcademicYear"
  SET "status"='CLOSED',"syncVersion"="syncVersion"+1,"updatedAt"=now()
  WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid AND "status" IN ('ACTIVE','PLANNED') AND "deletedAt" IS NULL
  RETURNING "id","name","startsOn","endsOn","status"::text AS "status","syncVersion","createdAt","updatedAt"`;
 if(!rows.length)return json(404,{error:"Année scolaire introuvable ou déjà clôturée."});
 await recordAcademicYearChange(tx,c.organizationId,rows[0]);
 return json(200,{academicYear:rows[0]});
};
const listClasses:TenantRoute=async(r,c,tx)=>{
 const params=new URL(r.url).searchParams;const year=params.get("academicYearId");if(year&&!UUID.test(year))return json(400,{error:"Année scolaire invalide."});
 const pageRaw=Number(params.get("page")??"1"),limitRaw=Number(params.get("limit")??"20");
 const page=Number.isInteger(pageRaw)?Math.max(1,Math.min(100000,pageRaw)):1,limit=Number.isInteger(limitRaw)?Math.max(1,Math.min(1000,limitRaw)):20;
 const search=(params.get("search")??"").trim().slice(0,100),stage=params.get("educationStage"),grade=params.get("gradeLevel");
 if(stage&&(stage.trim().length===0||stage.length>30))return json(400,{error:"Cycle ou niveau invalide."});
 if(grade&&(grade.trim().length===0||grade.length>40))return json(400,{error:"Année d’étude invalide."});
 const rows=await tx.$queryRaw<unknown[]> `
 SELECT cl."id",cl."name",cl."code",cl."educationStage",cl."gradeLevel",cl."capacity",cl."campusId",cp."name" AS "campusName",cl."academicYearId",ay."name" AS "academicYearName",cl."syncVersion",cl."createdAt",cl."updatedAt",
 (SELECT count(*)::int FROM public."StudentEnrollment" e WHERE e."organizationId"=cl."organizationId" AND e."schoolClassId"=cl."id" AND e."status"='ACTIVE') AS "enrolledCount"
 FROM public."SchoolClass" cl JOIN public."AcademicYear" ay ON ay."organizationId"=cl."organizationId" AND ay."id"=cl."academicYearId"
 LEFT JOIN public."Campus" cp ON cp."organizationId"=cl."organizationId" AND cp."id"=cl."campusId"
 WHERE cl."organizationId"=${c.organizationId}::uuid AND cl."deletedAt" IS NULL AND (${year}::uuid IS NULL OR cl."academicYearId"=${year}::uuid)
 AND (${stage}::text IS NULL OR cl."educationStage"=${stage})
 AND (${grade}::text IS NULL OR cl."gradeLevel"=${grade})
 AND (${search}='' OR cl."name" ILIKE '%'||${search}||'%' OR cl."code" ILIKE '%'||${search}||'%' OR cl."gradeLevel" ILIKE '%'||${search}||'%')
 ORDER BY ay."startsOn" DESC,cl."educationStage",cl."gradeLevel",cl."name" LIMIT ${limit} OFFSET ${(page-1)*limit}`;
 const totals=await tx.$queryRaw<Array<{count:number}>>`SELECT count(*)::int AS "count" FROM public."SchoolClass" cl
 WHERE cl."organizationId"=${c.organizationId}::uuid AND cl."deletedAt" IS NULL AND (${year}::uuid IS NULL OR cl."academicYearId"=${year}::uuid)
 AND (${stage}::text IS NULL OR cl."educationStage"=${stage})
 AND (${grade}::text IS NULL OR cl."gradeLevel"=${grade})
 AND (${search}='' OR cl."name" ILIKE '%'||${search}||'%' OR cl."code" ILIKE '%'||${search}||'%' OR cl."gradeLevel" ILIKE '%'||${search}||'%')`;
 return json(200,{classes:rows,total:totals[0]?.count??0,page,limit});};
const createClass:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await body(r);if(!b||Object.keys(b).some(k=>!["academicYearId","campusId","name","code","educationStage","gradeLevel","capacity"].includes(k))||!["academicYearId","name","code","educationStage","gradeLevel"].every(k=>Object.hasOwn(b,k)))return json(400,{error:"Données de classe invalides."});
 const year=b.academicYearId;const campus=b.campusId===undefined||b.campusId===null||b.campusId===""?null:b.campusId;
 const stage=typeof b.educationStage==="string"?b.educationStage:"";
 const name=typeof b.name==="string"?b.name.trim():"";const code=typeof b.code==="string"?b.code.trim().toUpperCase():"";const grade=typeof b.gradeLevel==="string"?b.gradeLevel.trim():"";const cap=b.capacity===undefined||b.capacity===null||b.capacity===""?null:b.capacity;
 if(typeof year!=="string"||!UUID.test(year)||!validEducationClassification(stage,grade)||(campus!==null&&(typeof campus!=="string"||!UUID.test(campus)))||name.length<1||name.length>100||!/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(code)||grade.length<1||grade.length>40||(cap!==null&&(!Number.isInteger(cap)||Number(cap)<1||Number(cap)>5000)))return json(400,{error:"Nom, code, niveau, capacité ou rattachement invalide."});
 const years=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."AcademicYear" WHERE "id"=${year}::uuid AND "organizationId"=${c.organizationId}::uuid AND "status"='ACTIVE' FOR SHARE`;
 if(!years.length)return json(409,{error:"L'année scolaire est introuvable ou clôturée."});
 if(campus!==null){const campuses=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."Campus" WHERE "id"=${campus}::uuid AND "organizationId"=${c.organizationId}::uuid`;if(!campuses.length)return json(400,{error:"Campus non valide pour cet établissement."});}
 const rows=await tx.$queryRaw<unknown[]> `INSERT INTO public."SchoolClass" ("id","organizationId","academicYearId","campusId","name","code","educationStage","gradeLevel","capacity") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${year}::uuid,${campus}::uuid,${name},${code},${stage},${grade},${cap}::int) ON CONFLICT ("organizationId","academicYearId","code") DO NOTHING RETURNING "id","name","code","educationStage","gradeLevel","capacity","campusId","academicYearId","syncVersion","createdAt","updatedAt"`;
 if(!rows.length)return json(409,{error:"Ce code existe déjà pour cette année scolaire."});
 const schoolClass=rows[0] as Record<string,unknown>;
 await recordCatalogChange(tx,c.organizationId,"school_class",String(schoolClass.id),Number(schoolClass.syncVersion),{...schoolClass});
 return json(201,{schoolClass});
};
const updateClass:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="PATCH")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const id=idFrom(r,"classes");if(!id)return json(400,{error:"Identifiant de classe invalide."});
 const b=await body(r);const allowed=["name","gradeLevel","educationStage","capacity","campusId"];if(!b||!Object.keys(b).length||Object.keys(b).some(k=>!allowed.includes(k)))return json(400,{error:"Données de modification invalides."});
 const name=b.name===undefined?null:typeof b.name==="string"?b.name.trim():"";const grade=b.gradeLevel===undefined?null:typeof b.gradeLevel==="string"?b.gradeLevel.trim():"";const stage=b.educationStage===undefined?undefined:typeof b.educationStage==="string"?b.educationStage:"";const cap=b.capacity===undefined?undefined:b.capacity===null||b.capacity===""?null:b.capacity;const campus=b.campusId===undefined?undefined:b.campusId===null||b.campusId===""?null:b.campusId;
 if(name===""||(name!==null&&name!==undefined&&name.length>100)||(stage!==undefined&&(stage.trim().length===0||stage.length>30))||grade===""||(grade!==null&&grade!==undefined&&grade.length>40)||(cap!==undefined&&cap!==null&&(!Number.isInteger(cap)||Number(cap)<1||Number(cap)>5000))||(campus!==undefined&&campus!==null&&(typeof campus!=="string"||!UUID.test(campus))))return json(400,{error:"Valeurs de classe invalides."});
 const locked=await tx.$queryRaw<Array<{id:string;enrolledCount:number;educationStage:string;gradeLevel:string}>> `
 SELECT cl."id",cl."educationStage",cl."gradeLevel",(SELECT count(*)::int FROM public."StudentEnrollment" e WHERE e."organizationId"=cl."organizationId" AND e."schoolClassId"=cl."id" AND e."status"='ACTIVE') AS "enrolledCount"
 FROM public."SchoolClass" cl WHERE cl."id"=${id}::uuid AND cl."organizationId"=${c.organizationId}::uuid AND cl."deletedAt" IS NULL FOR UPDATE OF cl`;
 if(!locked.length)return json(404,{error:"Classe introuvable."});
 const effectiveStage=stage??locked[0].educationStage,effectiveGrade=grade??locked[0].gradeLevel;
 if((stage!==undefined||b.gradeLevel!==undefined)&&!validEducationClassification(effectiveStage,effectiveGrade))return json(400,{error:"L'année d'étude ne correspond pas au cycle sélectionné."});
 if(cap!==undefined&&cap!==null&&Number(cap)<locked[0].enrolledCount)return json(409,{error:"La capacité ne peut pas être inférieure à l'effectif actuel ("+locked[0].enrolledCount+")."});
 if(campus){const cp=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."Campus" WHERE "id"=${campus}::uuid AND "organizationId"=${c.organizationId}::uuid`;if(!cp.length)return json(400,{error:"Campus non valide."});}
 const rows=await tx.$queryRaw<unknown[]> `UPDATE public."SchoolClass" SET "name"=COALESCE(${name},"name"),"gradeLevel"=COALESCE(${grade},"gradeLevel"),"educationStage"=COALESCE(${stage??null},"educationStage"),"capacity"=CASE WHEN ${cap!==undefined} THEN ${cap??null}::int ELSE "capacity" END,"campusId"=CASE WHEN ${campus!==undefined} THEN ${campus??null}::uuid ELSE "campusId" END,"syncVersion"="syncVersion"+1,"updatedAt"=now() WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid AND "deletedAt" IS NULL RETURNING "id","name","code","educationStage","gradeLevel","capacity","campusId","academicYearId","syncVersion","createdAt","updatedAt"`;
 if(!rows.length)return json(404,{error:"Classe introuvable."});
 const schoolClass=rows[0] as Record<string,unknown>;
 await recordCatalogChange(tx,c.organizationId,"school_class",String(schoolClass.id),Number(schoolClass.syncVersion),{...schoolClass});
 return json(200,{schoolClass});
};
const deleteClass:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="DELETE")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const id=idFrom(r,"classes");if(!id)return json(400,{error:"Identifiant de classe invalide."});
 const locked=await tx.$queryRaw<Array<{id:string;syncVersion:number;deletedAt:Date|null}>> `
 SELECT "id","syncVersion","deletedAt" FROM public."SchoolClass"
 WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid FOR UPDATE`;
 if(!locked.length||locked[0].deletedAt)return json(404,{error:"Classe active introuvable."});
 const refs=await tx.$queryRaw<Array<{enrollments:number;assessments:number;links:number}>> `
 SELECT
 (SELECT count(*)::int FROM public."StudentEnrollment" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${id}::uuid) AS "enrollments",
 (SELECT count(*)::int FROM public."Assessment" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${id}::uuid) AS "assessments",
 (SELECT count(*)::int FROM public."ClassSubject" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${id}::uuid AND "deletedAt" IS NULL) AS "links"`;
 const ref=refs[0];
 if(!ref||ref.enrollments>0||ref.assessments>0||ref.links>0)return json(409,{error:"Suppression impossible : retirez d’abord les inscriptions, évaluations et matières associées. L’historique scolaire est conservé."});
 const rows=await tx.$queryRaw<Array<{id:string;syncVersion:number;deletedAt:Date;updatedAt:Date}>> `
 UPDATE public."SchoolClass" SET "deletedAt"=now(),"syncVersion"="syncVersion"+1,"updatedAt"=now()
 WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid AND "deletedAt" IS NULL
 RETURNING "id","syncVersion","deletedAt","updatedAt"`;
 if(!rows.length)return json(404,{error:"Classe active introuvable."});
 const tombstone=rows[0];
 await recordCatalogChange(tx,c.organizationId,"school_class",tombstone.id,tombstone.syncVersion,{...tombstone});
 await tx.$queryRaw<unknown[]> `INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'school_class.deleted','SchoolClass',${tombstone.id}::uuid,jsonb_build_object('syncVersion',${tombstone.syncVersion}))`;
 return json(200,{deleted:true,schoolClass:tombstone});
};
const listEnrollments:TenantRoute=async(r,c,tx)=>{
 const params=new URL(r.url).searchParams;const classId=params.get("classId"),studentId=params.get("studentId");if(classId&&!UUID.test(classId))return json(400,{error:"Classe invalide."});if(studentId&&!UUID.test(studentId))return json(400,{error:"Élève invalide."});
 const pageRaw=Number(params.get("page")??"1"),limitRaw=Number(params.get("limit")??"20");
 const page=Number.isInteger(pageRaw)?Math.max(1,Math.min(100000,pageRaw)):1,limit=Number.isInteger(limitRaw)?Math.max(1,Math.min(100,limitRaw)):20;
 const search=(params.get("search")??"").trim().slice(0,100),status=params.get("status");
 if(status&&!["ACTIVE","WITHDRAWN"].includes(status))return json(400,{error:"Statut d'affectation invalide."});
 const rows=await tx.$queryRaw<unknown[]> `
 SELECT e."id",e."studentId",e."schoolClassId",e."academicYearId",e."status"::text AS "status",e."enrolledAt",e."withdrawnAt",s."studentCode",s."firstName",s."lastName",cl."name" AS "className",ay."name" AS "academicYearName"
 FROM public."StudentEnrollment" e JOIN public."Student" s ON s."organizationId"=e."organizationId" AND s."id"=e."studentId"
 JOIN public."SchoolClass" cl ON cl."organizationId"=e."organizationId" AND cl."id"=e."schoolClassId"
 JOIN public."AcademicYear" ay ON ay."organizationId"=e."organizationId" AND ay."id"=e."academicYearId"
 WHERE e."organizationId"=${c.organizationId}::uuid AND (${classId}::uuid IS NULL OR e."schoolClassId"=${classId}::uuid)
 AND (${studentId}::uuid IS NULL OR e."studentId"=${studentId}::uuid)
 AND (${status}::text IS NULL OR e."status"::text=${status})
 AND (${search}='' OR s."studentCode" ILIKE '%'||${search}||'%' OR s."firstName" ILIKE '%'||${search}||'%' OR s."lastName" ILIKE '%'||${search}||'%')
 ORDER BY e."enrolledAt" DESC,s."lastName",s."firstName" LIMIT ${limit} OFFSET ${(page-1)*limit}`;
 const totals=await tx.$queryRaw<Array<{count:number}>>`SELECT count(*)::int AS "count" FROM public."StudentEnrollment" e
 JOIN public."Student" s ON s."organizationId"=e."organizationId" AND s."id"=e."studentId"
 WHERE e."organizationId"=${c.organizationId}::uuid AND (${classId}::uuid IS NULL OR e."schoolClassId"=${classId}::uuid)
 AND (${studentId}::uuid IS NULL OR e."studentId"=${studentId}::uuid)
 AND (${status}::text IS NULL OR e."status"::text=${status})
 AND (${search}='' OR s."studentCode" ILIKE '%'||${search}||'%' OR s."firstName" ILIKE '%'||${search}||'%' OR s."lastName" ILIKE '%'||${search}||'%')`;
 return json(200,{enrollments:rows,total:totals[0]?.count??0,page,limit});};
const assignStudent:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await body(r);if(!b||Object.keys(b).some(k=>!["schoolClassId","studentId","replaceEnrollmentId"].includes(k))||typeof b.studentId!=="string"||!UUID.test(b.studentId)||typeof b.schoolClassId!=="string"||!UUID.test(b.schoolClassId)||(b.replaceEnrollmentId!==undefined&&(typeof b.replaceEnrollmentId!=="string"||!UUID.test(b.replaceEnrollmentId))))return json(400,{error:"Affectation invalide."});
 // Serialize all assignment changes for one student; the transaction keeps the old class if insertion fails.
 await tx.$queryRaw<unknown[]> `SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${b.studentId}, 0))) AS advisory_lock`;
 const students=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."Student" WHERE "id"=${b.studentId}::uuid AND "organizationId"=${c.organizationId}::uuid AND "status"='ACTIVE' FOR SHARE`;
 if(!students.length)return json(404,{error:"Élève actif introuvable dans cet établissement."});
 // Lock first; the count runs separately and sees commits made by prior lock holders.
 const classes=await tx.$queryRaw<Array<{id:string;academicYearId:string;capacity:number|null}>> `
 SELECT cl."id",cl."academicYearId",cl."capacity"
 FROM public."SchoolClass" cl JOIN public."AcademicYear" ay ON ay."organizationId"=cl."organizationId" AND ay."id"=cl."academicYearId"
 WHERE cl."id"=${b.schoolClassId}::uuid AND cl."organizationId"=${c.organizationId}::uuid AND cl."deletedAt" IS NULL AND ay."deletedAt" IS NULL AND ay."status"='ACTIVE' FOR UPDATE OF cl`;
 if(!classes.length)return json(404,{error:"Classe ou année scolaire active introuvable."});
 const cls=classes[0];
 const counts=await tx.$queryRaw<Array<{enrolledCount:number}>> `
 SELECT count(*)::int AS "enrolledCount" FROM public."StudentEnrollment" e
 WHERE e."organizationId"=${c.organizationId}::uuid AND e."schoolClassId"=${cls.id}::uuid
 AND e."status"='ACTIVE' AND e."deletedAt" IS NULL
 AND (${b.replaceEnrollmentId??null}::uuid IS NULL OR e."id"<>${b.replaceEnrollmentId??null}::uuid)`;
 const enrolledCount=counts[0]?.enrolledCount??0;
 if(b.replaceEnrollmentId){
  const previous=await tx.$queryRaw<Array<{id:string;studentId:string;academicYearId:string;schoolClassId:string}>> `SELECT "id","studentId","academicYearId","schoolClassId" FROM public."StudentEnrollment" WHERE "id"=${b.replaceEnrollmentId}::uuid AND "organizationId"=${c.organizationId}::uuid AND "studentId"=${b.studentId}::uuid AND "status"='ACTIVE' FOR UPDATE`;
  if(!previous.length)return json(409,{error:"L’affectation à remplacer n’est plus active. Actualisez le dossier."});
  if(previous[0].academicYearId!==cls.academicYearId)return json(409,{error:"Le changement de classe doit concerner la même année scolaire."});
  if(previous[0].schoolClassId===cls.id)return json(409,{error:"L’élève est déjà inscrit dans cette classe."});
 }
 if(cls.capacity!==null&&enrolledCount>=cls.capacity)return json(409,{error:"La capacité maximale de cette classe est atteinte."});
 let replacedEnrollment: EnrollmentSyncRow | null = null;
 if(b.replaceEnrollmentId){
  const withdrawn=await tx.$queryRaw<EnrollmentSyncRow[]> `UPDATE public."StudentEnrollment"
   SET "status"='WITHDRAWN',"withdrawnAt"=now(),"syncVersion"="syncVersion"+1,"updatedAt"=now()
   WHERE "id"=${b.replaceEnrollmentId}::uuid AND "organizationId"=${c.organizationId}::uuid AND "status"='ACTIVE'
   RETURNING "id","studentId","academicYearId","schoolClassId","status"::text AS "status","syncVersion","deletedAt","enrolledAt","withdrawnAt","createdAt","updatedAt"`;
  replacedEnrollment=withdrawn[0]??null;
 }
 const rows=await tx.$queryRaw<EnrollmentSyncRow[]> `INSERT INTO public."StudentEnrollment" ("id","organizationId","studentId","academicYearId","schoolClassId")
  VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${b.studentId}::uuid,${cls.academicYearId}::uuid,${cls.id}::uuid)
  ON CONFLICT DO NOTHING
  RETURNING "id","studentId","academicYearId","schoolClassId","status"::text AS "status","syncVersion","deletedAt","enrolledAt","withdrawnAt","createdAt","updatedAt"`;
 if(!rows.length){
  if(replacedEnrollment)await tx.$queryRaw<unknown[]> `UPDATE public."StudentEnrollment" SET "status"='ACTIVE',"withdrawnAt"=NULL,"syncVersion"="syncVersion"-1,"updatedAt"=now() WHERE "id"=${b.replaceEnrollmentId}::uuid AND "organizationId"=${c.organizationId}::uuid AND "studentId"=${b.studentId}::uuid AND "status"='WITHDRAWN'`;
  return json(409,{error:"Cet élève possède déjà une affectation active pour cette année scolaire."});
 }
 if(replacedEnrollment)await recordEnrollmentChange(tx,c.organizationId,replacedEnrollment);
 await recordEnrollmentChange(tx,c.organizationId,rows[0]);
 return json(201,{enrollment:rows[0],replacedEnrollmentId:b.replaceEnrollmentId??null});
};
const withdrawEnrollment:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="PATCH")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const id=idFrom(r,"enrollments");if(!id)return json(400,{error:"Affectation invalide."});
 const b=await body(r);if(!b||Object.keys(b).length!==1||b.status!=="WITHDRAWN")return json(400,{error:"Retrait explicite requis."});
 const rows=await tx.$queryRaw<EnrollmentSyncRow[]> `UPDATE public."StudentEnrollment"
  SET "status"='WITHDRAWN',"withdrawnAt"=now(),"syncVersion"="syncVersion"+1,"updatedAt"=now()
  WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid AND "status"='ACTIVE'
  RETURNING "id","studentId","academicYearId","schoolClassId","status"::text AS "status","syncVersion","deletedAt","enrolledAt","withdrawnAt","createdAt","updatedAt"`;
 if(!rows.length)return json(404,{error:"Affectation active introuvable."});
 await recordEnrollmentChange(tx,c.organizationId,rows[0]);
 return json(200,{enrollment:rows[0]});
};
export function createClassRouteHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 const protect=(permission:string,route:TenantRoute)=>createTenantContextMiddleware(auth,database,requirePermissions([permission],route));
 return {
  yearsList:protect("academic_year.read",listYears),yearCreate:protect("academic_year.create",createYear),yearClose:protect("academic_year.close",closeYear),
  classesList:protect("class.read",listClasses),classCreate:protect("class.create",createClass),classUpdate:protect("class.update",updateClass),classDelete:protect("class.delete",deleteClass),
  enrollmentsList:protect("enrollment.read",listEnrollments),enrollmentCreate:protect("enrollment.create",assignStudent),enrollmentWithdraw:protect("enrollment.withdraw",withdrawEnrollment),
 };
}
