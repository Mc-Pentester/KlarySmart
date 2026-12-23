import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";
import { recordCatalogChange } from "../sync/catalog-journal.js";
import { recordAssessmentChange } from "../sync/assessment-journal.js";

type Obj = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function json(status: number, body: unknown) { return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } }); }
function sameOrigin(r: Request) { const o=r.headers.get("Origin"); try { return !!o && o===new URL(r.url).origin; } catch { return false; } }
async function body(r: Request): Promise<Obj|null> {
 if (!/^application\/json(?:\s*;|\s*$)/i.test(r.headers.get("Content-Type")??"") || !r.body) return null;
 const reader=r.body.getReader(); const chunks:Uint8Array[]=[]; let size=0;
 try { while(true) { const {done,value}=await reader.read(); if(done) break; size+=value.byteLength; if(size>16384){await reader.cancel();return null;} chunks.push(value); } } catch { return null; } finally { reader.releaseLock(); }
 try { const bytes=new Uint8Array(size); let p=0; for(const c of chunks){bytes.set(c,p);p+=c.byteLength;} const x:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)); return x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Obj:null; } catch { return null; }
}
function date(v:unknown):v is string { if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false; const d=new Date(v+"T00:00:00Z");return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v; }
function pathId(r:Request, segment:string):string|null { const m=new URL(r.url).pathname.match(new RegExp("/"+segment+"/("+UUID.source.slice(1,-1)+")")); return m?.[1]??null; }

const subjectsList:TenantRoute=async(_r,c,tx)=>{
 const rows=await tx.$queryRaw<unknown[]> `SELECT s."id",s."code",s."name",s."createdAt",
 (SELECT count(*)::int FROM public."ClassSubject" cs WHERE cs."organizationId"=s."organizationId" AND cs."subjectId"=s."id" AND cs."deletedAt" IS NULL) AS "classCount",s."syncVersion",s."updatedAt"
 FROM public."Subject" s WHERE s."organizationId"=${c.organizationId}::uuid AND s."deletedAt" IS NULL ORDER BY s."name"`;
 return json(200,{subjects:rows});
};
const subjectCreate:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await body(r);if(!b||Object.keys(b).sort().join(",")!=="code,name"||typeof b.code!=="string"||typeof b.name!=="string")return json(400,{error:"Code et nom de matière obligatoires."});
 const code=b.code.trim().toUpperCase(),name=b.name.trim();if(!/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(code)||name.length<2||name.length>120)return json(400,{error:"Code ou nom de matière invalide."});
 const rows=await tx.$queryRaw<unknown[]> `INSERT INTO public."Subject" ("id","organizationId","code","name") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${code},${name}) ON CONFLICT ("organizationId","code") DO NOTHING RETURNING "id","code","name","syncVersion","createdAt","updatedAt"`;
 if(!rows.length)return json(409,{error:"Ce code de matière existe déjà."});
 const subject=rows[0] as Record<string,unknown>;
 await recordCatalogChange(tx,c.organizationId,"subject",String(subject.id),Number(subject.syncVersion),{...subject});
 return json(201,{subject});
};
const subjectDelete:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="DELETE")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const id=pathId(r,"subjects");if(!id)return json(400,{error:"Identifiant de matière invalide."});
 const locked=await tx.$queryRaw<Array<{id:string;syncVersion:number;deletedAt:Date|null}>> `
 SELECT "id","syncVersion","deletedAt" FROM public."Subject" WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid FOR UPDATE`;
 if(!locked.length||locked[0].deletedAt)return json(404,{error:"Matière active introuvable."});
 const refs=await tx.$queryRaw<Array<{links:number;assessments:number}>> `
 SELECT (SELECT count(*)::int FROM public."ClassSubject" WHERE "organizationId"=${c.organizationId}::uuid AND "subjectId"=${id}::uuid AND "deletedAt" IS NULL) AS "links",
 (SELECT count(*)::int FROM public."Assessment" WHERE "organizationId"=${c.organizationId}::uuid AND "subjectId"=${id}::uuid) AS "assessments"`;
 if(!refs[0]||refs[0].links>0||refs[0].assessments>0)return json(409,{error:"Suppression impossible : cette matière est encore affectée à une classe ou utilisée dans une évaluation."});
 const rows=await tx.$queryRaw<Array<{id:string;syncVersion:number;deletedAt:Date;updatedAt:Date}>> `
 UPDATE public."Subject" SET "deletedAt"=now(),"syncVersion"="syncVersion"+1,"updatedAt"=now()
 WHERE "id"=${id}::uuid AND "organizationId"=${c.organizationId}::uuid AND "deletedAt" IS NULL
 RETURNING "id","syncVersion","deletedAt","updatedAt"`;
 if(!rows.length)return json(404,{error:"Matière active introuvable."});
 const tombstone=rows[0];await recordCatalogChange(tx,c.organizationId,"subject",tombstone.id,tombstone.syncVersion,{...tombstone});
 await tx.$queryRaw<unknown[]> `INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'subject.deleted','Subject',${tombstone.id}::uuid,jsonb_build_object('syncVersion',${tombstone.syncVersion}))`;
 return json(200,{deleted:true,subject:tombstone});
};
const classSubjectDelete:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="DELETE")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await body(r);if(!b||Object.keys(b).sort().join(",")!=="academicYearId,classId,subjectId"||typeof b.classId!=="string"||!UUID.test(b.classId)||typeof b.academicYearId!=="string"||!UUID.test(b.academicYearId)||typeof b.subjectId!=="string"||!UUID.test(b.subjectId))return json(400,{error:"Affectation de matière invalide."});
 const locked=await tx.$queryRaw<Array<{syncVersion:number;deletedAt:Date|null}>> `
 SELECT "syncVersion","deletedAt" FROM public."ClassSubject" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${b.classId}::uuid AND "academicYearId"=${b.academicYearId}::uuid AND "subjectId"=${b.subjectId}::uuid FOR UPDATE`;
 if(!locked.length||locked[0].deletedAt)return json(404,{error:"Affectation active introuvable."});
 const used=await tx.$queryRaw<Array<{count:number}>> `SELECT count(*)::int AS "count" FROM public."Assessment" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${b.classId}::uuid AND "academicYearId"=${b.academicYearId}::uuid AND "subjectId"=${b.subjectId}::uuid`;
 if((used[0]?.count??0)>0)return json(409,{error:"Cette matière ne peut pas être retirée : elle est utilisée dans une évaluation."});
 const rows=await tx.$queryRaw<Array<{schoolClassId:string;academicYearId:string;subjectId:string;syncVersion:number;deletedAt:Date;updatedAt:Date}>> `
 UPDATE public."ClassSubject" SET "deletedAt"=now(),"syncVersion"="syncVersion"+1,"updatedAt"=now()
 WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${b.classId}::uuid AND "academicYearId"=${b.academicYearId}::uuid AND "subjectId"=${b.subjectId}::uuid AND "deletedAt" IS NULL
 RETURNING "schoolClassId","academicYearId","subjectId","syncVersion","deletedAt","updatedAt"`;
 if(!rows.length)return json(404,{error:"Affectation active introuvable."});
 const tombstone=rows[0],entityId=[tombstone.schoolClassId,tombstone.academicYearId,tombstone.subjectId].join(":");
 await recordCatalogChange(tx,c.organizationId,"class_subject",entityId,tombstone.syncVersion,{...tombstone});
 await tx.$queryRaw<unknown[]> `INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'class_subject.deleted','ClassSubject',${entityId},jsonb_build_object('schoolClassId',${tombstone.schoolClassId},'academicYearId',${tombstone.academicYearId},'subjectId',${tombstone.subjectId},'syncVersion',${tombstone.syncVersion}))`;
 return json(200,{deleted:true,classSubject:tombstone});
};
const assessmentList:TenantRoute=async(r,c,tx)=>{
 const p=new URL(r.url).searchParams,classId=p.get("classId"),yearId=p.get("academicYearId"),period=p.get("period");
 if(!classId||!UUID.test(classId)||!yearId||!UUID.test(yearId)|| (period!==null&&(period.trim().length<1||period.length>40)))return json(400,{error:"Classe et année scolaire valides obligatoires."});
 const rows=await tx.$queryRaw<unknown[]> `SELECT a."id",a."title",a."assessmentType",a."period",a."heldOn",a."maxPoints",a."coefficient",a."status"::text AS "status",a."publishedAt",s."id" AS "subjectId",s."name" AS "subjectName",s."code" AS "subjectCode",
 (SELECT count(*)::int FROM public."Grade" g WHERE g."organizationId"=a."organizationId" AND g."assessmentId"=a."id") AS "gradesCount",
 (SELECT count(*)::int FROM public."StudentEnrollment" e WHERE e."organizationId"=a."organizationId" AND e."schoolClassId"=a."schoolClassId" AND e."academicYearId"=a."academicYearId" AND e."status"='ACTIVE') AS "studentsCount"
 FROM public."Assessment" a JOIN public."Subject" s ON s."organizationId"=a."organizationId" AND s."id"=a."subjectId"
 WHERE a."organizationId"=${c.organizationId}::uuid AND a."schoolClassId"=${classId}::uuid AND a."academicYearId"=${yearId}::uuid AND (${period}::text IS NULL OR a."period"=${period})
 ORDER BY a."heldOn" DESC,a."createdAt" DESC`;
 return json(200,{assessments:rows});
};
const assessmentCreate:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await body(r);const keys=["academicYearId","assessmentType","classId","coefficient","heldOn","maxPoints","period","subjectId","title"];
 if(!b||Object.keys(b).sort().join(",")!==keys.sort().join(",")||typeof b.classId!=="string"||!UUID.test(b.classId)||typeof b.academicYearId!=="string"||!UUID.test(b.academicYearId)||typeof b.subjectId!=="string"||!UUID.test(b.subjectId)||typeof b.title!=="string"||typeof b.assessmentType!=="string"||typeof b.period!=="string"||!date(b.heldOn))return json(400,{error:"Données d’évaluation invalides."});
 const title=b.title.trim(),type=b.assessmentType.trim(),period=b.period.trim(),max=Number(b.maxPoints),coef=Number(b.coefficient);
 if(title.length<2||title.length>160||type.length<1||type.length>40||period.length<1||period.length>40||!Number.isFinite(max)||max<=0||max>10000||!Number.isFinite(coef)||coef<=0||coef>100)return json(400,{error:"Titre, période, barème ou coefficient invalide."});
 const classRows=await tx.$queryRaw<Array<{id:string}>> `SELECT cl."id" FROM public."SchoolClass" cl JOIN public."AcademicYear" ay ON ay."organizationId"=cl."organizationId" AND ay."id"=cl."academicYearId" WHERE cl."organizationId"=${c.organizationId}::uuid AND cl."id"=${b.classId}::uuid AND cl."academicYearId"=${b.academicYearId}::uuid AND cl."deletedAt" IS NULL AND ay."status"='ACTIVE' FOR SHARE OF cl`;
 if(!classRows.length)return json(404,{error:"Classe ou année scolaire active introuvable."});
 const linked=await tx.$queryRaw<Array<{id:string}>> `SELECT cs."subjectId" AS "id" FROM public."ClassSubject" cs JOIN public."Subject" s ON s."organizationId"=cs."organizationId" AND s."id"=cs."subjectId" WHERE cs."organizationId"=${c.organizationId}::uuid AND cs."schoolClassId"=${b.classId}::uuid AND cs."academicYearId"=${b.academicYearId}::uuid AND cs."subjectId"=${b.subjectId}::uuid AND cs."deletedAt" IS NULL AND s."deletedAt" IS NULL FOR SHARE OF cs,s`;
 if(!linked.length)return json(409,{error:"Cette matière n’est pas affectée à la classe pour cette année scolaire."});
 const rows=await tx.$queryRaw<Array<{id:string;syncVersion:number}>> `INSERT INTO public."Assessment" ("id","organizationId","schoolClassId","academicYearId","subjectId","title","assessmentType","period","heldOn","maxPoints","coefficient","createdByUserId")
 VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${b.classId}::uuid,${b.academicYearId}::uuid,${b.subjectId}::uuid,${title},${type},${period},${b.heldOn}::date,${max},${coef},${c.userId}::uuid)
 RETURNING "id","syncVersion","title","assessmentType","period","heldOn","maxPoints","coefficient","status"::text AS "status"`;
 if(!rows.length)return json(500,{error:"Création de l’évaluation impossible."});
 await recordAssessmentChange(tx,c.organizationId,rows[0].id,rows[0].syncVersion);
 return json(201,{assessment:rows[0]});
};
const gradesList:TenantRoute=async(r,c,tx)=>{
 const id=pathId(r,"assessments");if(!id)return json(400,{error:"Identifiant d’évaluation invalide."});
 const assessments=await tx.$queryRaw<Array<{id:string;classId:string;yearId:string;maxPoints:string;status:string;title:string;subjectName:string;period:string;coefficient:string}>> `SELECT a."id",a."schoolClassId" AS "classId",a."academicYearId" AS "yearId",a."maxPoints"::text AS "maxPoints",a."status"::text AS "status",a."title",s."name" AS "subjectName",a."period",a."coefficient"::text AS "coefficient"
 FROM public."Assessment" a JOIN public."Subject" s ON s."organizationId"=a."organizationId" AND s."id"=a."subjectId" WHERE a."organizationId"=${c.organizationId}::uuid AND a."id"=${id}::uuid`;
 if(!assessments.length)return json(404,{error:"Évaluation introuvable."});
 const rows=await tx.$queryRaw<unknown[]> `SELECT e."id" AS "enrollmentId",st."studentCode",st."firstName",st."lastName",g."id" AS "gradeId",g."points",g."comment"
 FROM public."StudentEnrollment" e JOIN public."Student" st ON st."organizationId"=e."organizationId" AND st."id"=e."studentId"
 LEFT JOIN public."Grade" g ON g."organizationId"=e."organizationId" AND g."assessmentId"=${id}::uuid AND g."enrollmentId"=e."id"
 WHERE e."organizationId"=${c.organizationId}::uuid AND e."schoolClassId"=${assessments[0].classId}::uuid AND e."academicYearId"=${assessments[0].yearId}::uuid AND e."status"='ACTIVE'
 ORDER BY st."lastName",st."firstName",st."studentCode"`;
 return json(200,{assessment:assessments[0],students:rows});
};
const gradesSave:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="PUT")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const id=pathId(r,"assessments");if(!id)return json(400,{error:"Identifiant d’évaluation invalide."});
 const b=await body(r);if(!b||Object.keys(b).length!==1||!Array.isArray(b.grades)||b.grades.length<1||b.grades.length>500)return json(400,{error:"Liste de notes invalide."});
 const seen=new Set<string>();for(const row of b.grades){if(!row||typeof row!=="object"||Array.isArray(row))return json(400,{error:"Ligne de note invalide."});const x=row as Obj;if(typeof x.enrollmentId!=="string"||!UUID.test(x.enrollmentId)||seen.has(x.enrollmentId)||typeof x.points!=="number"||!Number.isFinite(x.points)||x.points<0||x.points>10000||(x.comment!==undefined&&x.comment!==null&&(typeof x.comment!=="string"||x.comment.length>500)))return json(400,{error:"Chaque élève doit avoir une note numérique valide et unique."});seen.add(x.enrollmentId);}
 const a=await tx.$queryRaw<Array<{classId:string;yearId:string;maxPoints:number;status:string;syncVersion:number}>> `SELECT "schoolClassId" AS "classId","academicYearId" AS "yearId","maxPoints"::float8 AS "maxPoints","status"::text AS "status","syncVersion" FROM public."Assessment" WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${id}::uuid FOR UPDATE`;
 if(!a.length)return json(404,{error:"Évaluation introuvable."});if(a[0].status!=="DRAFT")return json(409,{error:"Cette évaluation est publiée et ne peut plus être modifiée."});
 const expected=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."StudentEnrollment" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${a[0].classId}::uuid AND "academicYearId"=${a[0].yearId}::uuid AND "status"='ACTIVE' ORDER BY "id" FOR SHARE`;
 const ids=expected.map(x=>x.id).sort(),submitted=[...seen].sort();if(ids.length!==submitted.length||ids.some((x,i)=>x!==submitted[i]))return json(400,{error:"La saisie doit couvrir exactement tous les élèves actifs de la classe."});
 if((b.grades as Obj[]).some(x=>Number(x.points)>a[0].maxPoints))return json(400,{error:"Une note dépasse le barème de cette évaluation."});
 const nextVersion=a[0].syncVersion+1;
 await tx.$queryRaw<unknown[]> `UPDATE public."Assessment" SET "syncVersion"=${nextVersion},"updatedAt"=now() WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${id}::uuid AND "syncVersion"=${a[0].syncVersion}`;
 for(const row of b.grades as Obj[]){await tx.$queryRaw<unknown[]> `INSERT INTO public."Grade" ("id","organizationId","assessmentId","enrollmentId","schoolClassId","academicYearId","points","comment","recordedByUserId","syncVersion")
 VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${id}::uuid,${row.enrollmentId}::uuid,${a[0].classId}::uuid,${a[0].yearId}::uuid,${row.points},${typeof row.comment==="string"?row.comment.trim()||null:null},${c.userId}::uuid,${nextVersion})
 ON CONFLICT ("organizationId","assessmentId","enrollmentId") DO UPDATE SET "points"=EXCLUDED."points","comment"=EXCLUDED."comment","syncVersion"=EXCLUDED."syncVersion","updatedByUserId"=${c.userId}::uuid,"updatedAt"=now()`;}
 await recordAssessmentChange(tx,c.organizationId,id,nextVersion);
 await tx.$queryRaw<unknown[]> `INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'grade.save','Assessment',${id},${JSON.stringify({count:(b.grades as Obj[]).length,syncVersion:nextVersion})}::jsonb)`;
 return json(200,{saved:(b.grades as Obj[]).length,syncVersion:nextVersion});
};
const publish:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const id=pathId(r,"assessments");if(!id)return json(400,{error:"Identifiant d’évaluation invalide."});
 const a=await tx.$queryRaw<Array<{classId:string;yearId:string;status:string;syncVersion:number}>> `SELECT "schoolClassId" AS "classId","academicYearId" AS "yearId","status"::text AS "status","syncVersion" FROM public."Assessment" WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${id}::uuid FOR UPDATE`;
 if(!a.length)return json(404,{error:"Évaluation introuvable."});if(a[0].status==="PUBLISHED")return json(409,{error:"Cette évaluation est déjà publiée."});
 const counts=await tx.$queryRaw<Array<{students:number;grades:number}>> `SELECT (SELECT count(*)::int FROM public."StudentEnrollment" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${a[0].classId}::uuid AND "academicYearId"=${a[0].yearId}::uuid AND "status"='ACTIVE') AS students,(SELECT count(*)::int FROM public."Grade" WHERE "organizationId"=${c.organizationId}::uuid AND "assessmentId"=${id}::uuid) AS grades`;
 if(!counts[0]||counts[0].students===0||counts[0].students!==counts[0].grades)return json(409,{error:"Publication impossible : chaque élève actif doit avoir une note."});
 const nextVersion=a[0].syncVersion+1;
 const rows=await tx.$queryRaw<unknown[]> `UPDATE public."Assessment" SET "status"='PUBLISHED',"publishedAt"=now(),"publishedByUserId"=${c.userId}::uuid,"syncVersion"=${nextVersion},"updatedAt"=now() WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${id}::uuid AND "syncVersion"=${a[0].syncVersion} RETURNING "id","status"::text AS "status","publishedAt","syncVersion"`;
 if(!rows.length)return json(409,{error:"L’évaluation a été modifiée simultanément."});
 await recordAssessmentChange(tx,c.organizationId,id,nextVersion);
 await tx.$queryRaw<unknown[]> `INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'grade.publish','Assessment',${id},${JSON.stringify({syncVersion:nextVersion})}::jsonb)`;
 return json(200,{assessment:rows[0]});
};


const averagesList:TenantRoute=async(r,c,tx)=>{
 const p=new URL(r.url).searchParams,classId=p.get("classId"),yearId=p.get("academicYearId"),period=p.get("period");
 if(!classId||!UUID.test(classId)||!yearId||!UUID.test(yearId)||(period!==null&&(period.trim().length<1||period.length>40)))return json(400,{error:"Classe et année scolaire obligatoires."});
 const rows=await tx.$queryRaw<unknown[]> `SELECT e."id" AS "enrollmentId",st."studentCode",st."firstName",st."lastName",s."id" AS "subjectId",s."name" AS "subjectName",
 ROUND((SUM((g."points"/a."maxPoints")*20*a."coefficient")/NULLIF(SUM(a."coefficient"),0))::numeric,2) AS "averageOn20",
 COUNT(g."id")::int AS "assessmentsCount"
 FROM public."StudentEnrollment" e JOIN public."Student" st ON st."organizationId"=e."organizationId" AND st."id"=e."studentId"
 JOIN public."Grade" g ON g."organizationId"=e."organizationId" AND g."enrollmentId"=e."id"
 JOIN public."Assessment" a ON a."organizationId"=g."organizationId" AND a."id"=g."assessmentId" AND a."status"='PUBLISHED'
 JOIN public."Subject" s ON s."organizationId"=a."organizationId" AND s."id"=a."subjectId"
 WHERE e."organizationId"=${c.organizationId}::uuid AND e."schoolClassId"=${classId}::uuid AND e."academicYearId"=${yearId}::uuid AND e."status"='ACTIVE' AND a."schoolClassId"=${classId}::uuid AND a."academicYearId"=${yearId}::uuid AND (${period}::text IS NULL OR a."period"=${period})
 GROUP BY e."id",st."studentCode",st."firstName",st."lastName",s."id",s."name"
 ORDER BY st."lastName",st."firstName",s."name"`;
 const overall=await tx.$queryRaw<unknown[]> `SELECT e."id" AS "enrollmentId",
 ROUND((SUM((g."points"/a."maxPoints")*20*a."coefficient")/NULLIF(SUM(a."coefficient"),0))::numeric,2) AS "overallAverageOn20",
 COUNT(g."id")::int AS "assessmentsCount"
 FROM public."StudentEnrollment" e JOIN public."Grade" g ON g."organizationId"=e."organizationId" AND g."enrollmentId"=e."id"
 JOIN public."Assessment" a ON a."organizationId"=g."organizationId" AND a."id"=g."assessmentId" AND a."status"='PUBLISHED'
 WHERE e."organizationId"=${c.organizationId}::uuid AND e."schoolClassId"=${classId}::uuid AND e."academicYearId"=${yearId}::uuid AND e."status"='ACTIVE' AND a."schoolClassId"=${classId}::uuid AND a."academicYearId"=${yearId}::uuid AND (${period}::text IS NULL OR a."period"=${period})
 GROUP BY e."id" ORDER BY e."id"`;
 return json(200,{averages:rows,overall});
};

const classSubjectsList:TenantRoute=async(r,c,tx)=>{
 const p=new URL(r.url).searchParams, classId=p.get("classId"), yearId=p.get("academicYearId");
 if(!classId||!UUID.test(classId)||!yearId||!UUID.test(yearId))return json(400,{error:"Classe et année scolaire obligatoires."});
 const rows=await tx.$queryRaw<unknown[]> `SELECT s."id",s."code",s."name" FROM public."ClassSubject" cs JOIN public."Subject" s ON s."organizationId"=cs."organizationId" AND s."id"=cs."subjectId" WHERE cs."organizationId"=${c.organizationId}::uuid AND cs."schoolClassId"=${classId}::uuid AND cs."academicYearId"=${yearId}::uuid AND cs."deletedAt" IS NULL AND s."deletedAt" IS NULL ORDER BY s."name"`;
 return json(200,{subjects:rows});
};
const classSubjectAssign:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await body(r);if(!b||Object.keys(b).sort().join(",")!=="academicYearId,classId,subjectId"||typeof b.classId!=="string"||!UUID.test(b.classId)||typeof b.academicYearId!=="string"||!UUID.test(b.academicYearId)||typeof b.subjectId!=="string"||!UUID.test(b.subjectId))return json(400,{error:"Affectation de matière invalide."});
 const cls=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."SchoolClass" WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.classId}::uuid AND "academicYearId"=${b.academicYearId}::uuid AND "deletedAt" IS NULL FOR SHARE`;
 const subject=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."Subject" WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.subjectId}::uuid AND "deletedAt" IS NULL FOR SHARE`;
 if(!cls.length||!subject.length)return json(404,{error:"Classe, année ou matière introuvable dans cet établissement."});
 const rows=await tx.$queryRaw<unknown[]> `INSERT INTO public."ClassSubject" AS existing ("organizationId","schoolClassId","academicYearId","subjectId") VALUES (${c.organizationId}::uuid,${b.classId}::uuid,${b.academicYearId}::uuid,${b.subjectId}::uuid) ON CONFLICT ("organizationId","schoolClassId","academicYearId","subjectId") DO UPDATE SET "deletedAt"=NULL,"syncVersion"=existing."syncVersion"+1,"updatedAt"=now() WHERE existing."deletedAt" IS NOT NULL RETURNING "organizationId","schoolClassId","academicYearId","subjectId","syncVersion","createdAt","updatedAt"`;
 const created=rows.length===1;
 if(created){const link=rows[0] as Record<string,unknown>;const entityId=[link.schoolClassId,link.academicYearId,link.subjectId].join(":");await recordCatalogChange(tx,c.organizationId,"class_subject",entityId,Number(link.syncVersion),{...link});}
 return json(created?201:200,{assigned:true,created});
};

export function createGradeRouteHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 const protect=(permission:string,route:TenantRoute)=>createTenantContextMiddleware(auth,database,requirePermissions([permission],route));
 const gradesSaveAuthorized:TenantRoute=async(r,c,tx)=>{
  const id=pathId(r,"assessments");
  if(!id)return gradesSave(r,c,tx);
  const existing=await tx.$queryRaw<Array<{count:number}>> `SELECT COUNT(*)::int AS "count" FROM public."Grade" WHERE "organizationId"=${c.organizationId}::uuid AND "assessmentId"=${id}::uuid`;
  const permission=existing[0]?.count>0?"grade.update":"grade.create";
  return requirePermissions([permission],gradesSave)(r,c,tx);
 };
 return {subjectsList:protect("subject.read",subjectsList),subjectCreate:protect("subject.create",subjectCreate),subjectDelete:protect("subject.delete",subjectDelete),classSubjectsList:protect("subject.read",classSubjectsList),classSubjectAssign:protect("subject.update",classSubjectAssign),classSubjectDelete:protect("class_subject.delete",classSubjectDelete),assessmentsList:protect("assessment.read",assessmentList),averagesList:protect("grade.read",averagesList),assessmentCreate:protect("assessment.create",assessmentCreate),gradesList:protect("grade.read",gradesList),gradesSave:createTenantContextMiddleware(auth,database,gradesSaveAuthorized),publish:protect("grade.publish",publish)};
}
