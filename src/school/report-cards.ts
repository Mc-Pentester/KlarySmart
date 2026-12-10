import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type Body = { classId: string; academicYearId: string; period: string; comment?: string };
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
function validBody(x:unknown):x is Body { if(!x||typeof x!=="object"||Array.isArray(x))return false;const b=x as Record<string,unknown>;return Object.keys(b).every(k=>["classId","academicYearId","period","comment"].includes(k))&&typeof b.classId==="string"&&UUID.test(b.classId)&&typeof b.academicYearId==="string"&&UUID.test(b.academicYearId)&&typeof b.period==="string"&&b.period.trim().length>0&&b.period===b.period.trim()&&b.period.length<=40&&(b.comment===undefined||(typeof b.comment==="string"&&b.comment.length<=1000));}
async function readBody(r:Request):Promise<unknown>{if(!/^application\/json(?:\s*;|\s*$)/i.test(r.headers.get("Content-Type")??"")||!r.body)return null;const reader=r.body.getReader();const chunks:Uint8Array[]=[];let size=0;try{while(true){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>8192){await reader.cancel();return null;}chunks.push(x.value);}}catch{return null;}finally{reader.releaseLock();}try{const b=new Uint8Array(size);let o=0;for(const x of chunks){b.set(x,o);o+=x.length;}return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));}catch{return null;}}
function sameOrigin(r:Request){const o=r.headers.get("Origin");try{return !!o&&o===new URL(r.url).origin;}catch{return false;}}
async function preview(tx:Parameters<TenantRoute>[2],org:string,b:Body){
 const classes=await tx.$queryRaw<Array<{id:string;name:string;code:string;yearName:string;organizationName:string}>> `
 SELECT cl."id",cl."name",cl."code",ay."name" AS "yearName",org."name" AS "organizationName"
 FROM public."SchoolClass" cl JOIN public."AcademicYear" ay ON ay."organizationId"=cl."organizationId" AND ay."id"=cl."academicYearId"
 JOIN public."Organization" org ON org."id"=cl."organizationId"
 WHERE cl."organizationId"=${org}::uuid AND cl."id"=${b.classId}::uuid AND cl."academicYearId"=${b.academicYearId}::uuid`;
 if(!classes.length)return null;
 const rows=await tx.$queryRaw<Array<{enrollmentId:string;studentId:string;admissionNumber:string;firstName:string;lastName:string;subjects:unknown;overallAverageOn20:string|null;assessmentsCount:number;absenceCount:number}>> `
 WITH published AS (
  SELECT a."id",a."subjectId",a."maxPoints"::numeric AS max_points,a."coefficient"::numeric AS coef,s."name" AS subject_name,
         g."enrollmentId",g."points"::numeric AS points,g."comment"
  FROM public."Assessment" a JOIN public."Subject" s ON s."organizationId"=a."organizationId" AND s."id"=a."subjectId"
  JOIN public."Grade" g ON g."organizationId"=a."organizationId" AND g."assessmentId"=a."id"
  WHERE a."organizationId"=${org}::uuid AND a."schoolClassId"=${b.classId}::uuid AND a."academicYearId"=${b.academicYearId}::uuid AND a."period"=${b.period} AND a."status"='PUBLISHED'
 ), subject_avg AS (
  SELECT "enrollmentId","subjectId",max(subject_name) AS subject_name,
   round(sum((points/max_points)*20*coef)/nullif(sum(coef),0),2) AS average,
   sum(coef) AS coefficient,count(*)::int AS count,
   jsonb_agg(jsonb_build_object('comment',"comment") ORDER BY "id") FILTER (WHERE "comment" IS NOT NULL AND length(trim("comment"))>0) AS comments
  FROM published GROUP BY "enrollmentId","subjectId"
 ), totals AS (
  SELECT "enrollmentId",round(sum(average*coefficient)/nullif(sum(coefficient),0),2) AS overall,sum("count")::int AS count
  FROM subject_avg GROUP BY "enrollmentId"
 )
 SELECT e."id" AS "enrollmentId",st."id" AS "studentId",st."admissionNumber",st."firstName",st."lastName",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('subjectId',sa."subjectId",'subjectName',sa.subject_name,'averageOn20',sa.average,'coefficient',sa.coefficient,'assessmentCount',sa.count,'comments',sa.comments) ORDER BY sa.subject_name) FROM subject_avg sa WHERE sa."enrollmentId"=e."id"),'[]'::jsonb) AS subjects,
  t.overall::text AS "overallAverageOn20",COALESCE(t.count,0)::int AS "assessmentsCount",
  (SELECT count(*)::int FROM public."AttendanceRecord" ar WHERE ar."organizationId"=e."organizationId" AND ar."enrollmentId"=e."id" AND ar."status"='ABSENT' AND ar."attendanceDate" BETWEEN (SELECT ay."startsOn" FROM public."AcademicYear" ay WHERE ay."organizationId"=e."organizationId" AND ay."id"=e."academicYearId") AND (SELECT ay."endsOn" FROM public."AcademicYear" ay WHERE ay."organizationId"=e."organizationId" AND ay."id"=e."academicYearId")) AS "absenceCount"
 FROM public."StudentEnrollment" e JOIN public."Student" st ON st."organizationId"=e."organizationId" AND st."id"=e."studentId"
 LEFT JOIN totals t ON t."enrollmentId"=e."id"
 WHERE e."organizationId"=${org}::uuid AND e."schoolClassId"=${b.classId}::uuid AND e."academicYearId"=${b.academicYearId}::uuid AND e."status"='ACTIVE'
 ORDER BY st."lastName",st."firstName",st."admissionNumber"`;
 return {schoolClass:classes[0],period:b.period,students:rows,eligible:rows.filter(x=>x.assessmentsCount>0).length};
}
const list:TenantRoute=async(r,c,tx)=>{
 const p=new URL(r.url).searchParams;const classId=p.get("classId"),yearId=p.get("academicYearId"),period=p.get("period");
 if(!classId||!UUID.test(classId)||!yearId||!UUID.test(yearId)||!period||period.length>40)return json(400,{error:"Classe, année scolaire et période obligatoires."});
 const result=await preview(tx,c.organizationId,{classId,academicYearId:yearId,period});
 return result?json(200,result):json(404,{error:"Classe introuvable pour cette année scolaire."});
};
const issue:TenantRoute=async(r,c,tx)=>{
 if(r.method!=="POST")return json(405,{error:"Méthode non autorisée."});if(!sameOrigin(r))return json(403,{error:"Origine non autorisée."});
 const b=await readBody(r);if(!validBody(b))return json(400,{error:"Données d'émission invalides."});
 await tx.$queryRaw<unknown[]> `SELECT pg_advisory_xact_lock(hashtextextended(${c.organizationId+b.classId+b.academicYearId+b.period},0))`;
 const lockedClass=await tx.$queryRaw<Array<{id:string}>> `SELECT "id" FROM public."SchoolClass" WHERE "organizationId"=${c.organizationId}::uuid AND "id"=${b.classId}::uuid AND "academicYearId"=${b.academicYearId}::uuid FOR UPDATE`;
 if(!lockedClass.length)return json(404,{error:"Classe introuvable."});
 await tx.$queryRaw<unknown[]> `SELECT "id" FROM public."StudentEnrollment" WHERE "organizationId"=${c.organizationId}::uuid AND "schoolClassId"=${b.classId}::uuid AND "academicYearId"=${b.academicYearId}::uuid AND "status"='ACTIVE' FOR SHARE`;
 const data=await preview(tx,c.organizationId,b);if(!data)return json(404,{error:"Classe introuvable."});
 const eligible=data.students.filter(x=>x.assessmentsCount>0);
 if(!eligible.length)return json(409,{error:"Aucune note publiée pour cette période."});
 const ids=eligible.map(x=>x.enrollmentId);
 const existing=await tx.$queryRaw<Array<{enrollmentId:string}>> `SELECT "enrollmentId" FROM public."ReportCard" WHERE "organizationId"=${c.organizationId}::uuid AND "academicYearId"=${b.academicYearId}::uuid AND "period"=${b.period} AND "enrollmentId"=ANY(${ids}::uuid[])`;
 if(existing.length)return json(409,{error:"Des bulletins existent déjà pour cette période. Aucun doublon n'a été émis.",existing:existing.length});
 const issued:string[]=[];
 for(const student of eligible){
  const snapshot={version:1,schoolClass:data.schoolClass,period:b.period,student:{id:student.studentId,admissionNumber:student.admissionNumber,firstName:student.firstName,lastName:student.lastName},subjects:student.subjects,overallAverageOn20:student.overallAverageOn20,assessmentsCount:student.assessmentsCount,absenceCount:student.absenceCount,generalComment:b.comment?.trim()||null,issuedAt:new Date().toISOString()};
  const id=randomUUID();
  await tx.$queryRaw<unknown[]> `INSERT INTO public."ReportCard" ("id","organizationId","enrollmentId","academicYearId","period","snapshot","issuedByUserId") VALUES (${id}::uuid,${c.organizationId}::uuid,${student.enrollmentId}::uuid,${b.academicYearId}::uuid,${b.period},${JSON.stringify(snapshot)}::jsonb,${c.userId}::uuid)`;
  await tx.$queryRaw<unknown[]> `INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${c.organizationId}::uuid,${c.userId}::uuid,'report_card.issued','ReportCard',${id}::uuid,jsonb_build_object('period',${b.period},'enrollmentId',${student.enrollmentId}))`;
  issued.push(id);
 }
 return json(201,{issued:issued.length,reportCardIds:issued,period:b.period});
};
const history:TenantRoute=async(r,c,tx)=>{
 const p=new URL(r.url).searchParams;const classId=p.get("classId"),yearId=p.get("academicYearId"),period=p.get("period");
 if(!classId||!UUID.test(classId)||!yearId||!UUID.test(yearId)||!period||period.length>40)return json(400,{error:"Classe, année scolaire et période obligatoires."});
 const rows=await tx.$queryRaw<unknown[]> `SELECT rc."id",rc."period",rc."status"::text AS "status",rc."issuedAt",rc."snapshot",st."firstName",st."lastName",st."admissionNumber"
 FROM public."ReportCard" rc JOIN public."StudentEnrollment" e ON e."organizationId"=rc."organizationId" AND e."id"=rc."enrollmentId"
 JOIN public."Student" st ON st."organizationId"=e."organizationId" AND st."id"=e."studentId"
 WHERE rc."organizationId"=${c.organizationId}::uuid AND rc."academicYearId"=${yearId}::uuid AND rc."period"=${period} AND e."schoolClassId"=${classId}::uuid ORDER BY st."lastName",st."firstName"`;
 return json(200,{reportCards:rows});
};
export function createReportCardHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 const protect=(permissions:string[],route:TenantRoute)=>createTenantContextMiddleware(auth,database,requirePermissions(permissions,route));
 return {preview:protect(["report.academic.read"],list),issue:protect(["report.academic.create","report.academic.publish"],issue),history:protect(["report.academic.read"],history)};
}
