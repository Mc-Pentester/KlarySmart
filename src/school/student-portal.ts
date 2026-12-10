import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

function json(status:number,body:unknown):Response{return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});}
function uuid(value:unknown):value is string{return typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);}
function sameOrigin(request:Request):boolean{const origin=request.headers.get("Origin");try{return !!origin&&origin===new URL(request.url).origin;}catch{return false;}}
async function readBody(request:Request):Promise<Record<string,unknown>|null>{
 if(!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type")??"")||!request.body)return null;
 try{const raw=await request.text();if(raw.length>4096)return null;const value:unknown=JSON.parse(raw);return value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;}catch{return null;}
}
const link:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="POST"||!sameOrigin(request))return json(request.method!=="POST"?405:403,{error:"Requête non autorisée."});
 const input=await readBody(request);
 if(!input||Object.keys(input).sort().join(",")!=="studentId,userId"||!uuid(input.studentId)||!uuid(input.userId))return json(400,{error:"Identifiants invalides."});
 const [student,member]=await Promise.all([
  tx.$queryRaw<Array<{id:string}>>\`SELECT "id" FROM public."Student" WHERE "id"=\${input.studentId}::uuid AND "organizationId"=\${context.organizationId}::uuid AND "status"='ACTIVE'\`,
  tx.$queryRaw<Array<{id:string}>>\`SELECT "id" FROM public."Membership" WHERE "userId"=\${input.userId}::uuid AND "organizationId"=\${context.organizationId}::uuid AND "status"='ACTIVE'\`,
 ]);
 if(!student.length||!member.length)return json(404,{error:"Élève ou compte actif introuvable dans cet établissement."});
 await tx.$queryRaw\`INSERT INTO public."StudentPortalLink" ("id","organizationId","studentId","userId","createdByUserId","status","revokedAt")
  VALUES (\${randomUUID()}::uuid,\${context.organizationId}::uuid,\${input.studentId}::uuid,\${input.userId}::uuid,\${context.userId}::uuid,'ACTIVE',NULL)
  ON CONFLICT ("organizationId","studentId","userId") DO UPDATE SET "status"='ACTIVE',"revokedAt"=NULL,"updatedAt"=now()\`;
 await tx.$queryRaw\`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
  VALUES (\${randomUUID()}::uuid,\${context.organizationId}::uuid,\${context.userId}::uuid,'student_portal.linked','Student',\${input.studentId},jsonb_build_object('userId',\${input.userId}))\`;
 return json(201,{linked:true});
};
const unlink:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="DELETE"||!sameOrigin(request))return json(request.method!=="DELETE"?405:403,{error:"Requête non autorisée."});
 const input=await readBody(request);
 if(!input||Object.keys(input).sort().join(",")!=="studentId,userId"||!uuid(input.studentId)||!uuid(input.userId))return json(400,{error:"Identifiants invalides."});
 const rows=await tx.$queryRaw<Array<{id:string}>>\`UPDATE public."StudentPortalLink" SET "status"='REVOKED',"revokedAt"=now(),"updatedAt"=now()
  WHERE "organizationId"=\${context.organizationId}::uuid AND "studentId"=\${input.studentId}::uuid AND "userId"=\${input.userId}::uuid AND "status"='ACTIVE' RETURNING "id"\`;
 if(!rows.length)return json(404,{error:"Rattachement actif introuvable."});
 await tx.$queryRaw\`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
  VALUES (\${randomUUID()}::uuid,\${context.organizationId}::uuid,\${context.userId}::uuid,'student_portal.revoked','Student',\${input.studentId},jsonb_build_object('userId',\${input.userId}))\`;
 return json(200,{revoked:true});
};
const summary:TenantRoute=async(request,context,tx)=>{
 if(request.method!=="GET")return json(405,{error:"Méthode non autorisée."});
 const students=await tx.$queryRaw<Array<{studentId:string;firstName:string;lastName:string;admissionNumber:string;dateOfBirth:string|null;className:string|null;academicYear:string|null;enrollmentId:string|null;schoolClassId:string|null;academicYearId:string|null}>>\`
  SELECT s."id" AS "studentId",s."firstName",s."lastName",s."admissionNumber",s."dateOfBirth"::text AS "dateOfBirth",
   cl."name" AS "className",ay."name" AS "academicYear",e."id" AS "enrollmentId",e."schoolClassId",e."academicYearId"
  FROM public."StudentPortalLink" l
  JOIN public."Student" s ON s."organizationId"=l."organizationId" AND s."id"=l."studentId"
  LEFT JOIN LATERAL (SELECT se.* FROM public."StudentEnrollment" se
   WHERE se."organizationId"=s."organizationId" AND se."studentId"=s."id" AND se."status"='ACTIVE'
   ORDER BY se."enrolledAt" DESC LIMIT 1) e ON true
  LEFT JOIN public."SchoolClass" cl ON cl."organizationId"=e."organizationId" AND cl."id"=e."schoolClassId" AND cl."academicYearId"=e."academicYearId"
  LEFT JOIN public."AcademicYear" ay ON ay."organizationId"=e."organizationId" AND ay."id"=e."academicYearId"
  WHERE l."organizationId"=\${context.organizationId}::uuid AND l."userId"=\${context.userId}::uuid AND l."status"='ACTIVE' AND s."status"='ACTIVE'
  ORDER BY s."lastName",s."firstName" LIMIT 2
 \`;
 if(students.length===0)return json(200,{student:null});
 if(students.length!==1)return json(409,{error:"Plusieurs dossiers élèves sont associés à ce compte. Contactez l’administration pour corriger le rattachement."});
 const student=students[0];
 const [attendance,reportCards,grades,timetable]=await Promise.all([
  student.enrollmentId?tx.$queryRaw<Array<{date:string;status:string;reason:string|null}>>\`SELECT "attendanceDate"::text AS "date","status"::text AS "status","reason" FROM public."AttendanceRecord"
   WHERE "organizationId"=\${context.organizationId}::uuid AND "enrollmentId"=\${student.enrollmentId}::uuid ORDER BY "attendanceDate" DESC LIMIT 30\`:Promise.resolve([]),
  student.enrollmentId?tx.$queryRaw<Array<{id:string;period:string;issuedAt:Date|string}>>\`SELECT "id","period","issuedAt" FROM public."ReportCard"
   WHERE "organizationId"=\${context.organizationId}::uuid AND "enrollmentId"=\${student.enrollmentId}::uuid AND "status"='ISSUED' ORDER BY "issuedAt" DESC\`:Promise.resolve([]),
  student.enrollmentId?tx.$queryRaw<Array<{assessmentTitle:string;subjectName:string;period:string;heldOn:string;points:string;maxPoints:string;coefficient:string}>>\`SELECT a."title" AS "assessmentTitle",s."name" AS "subjectName",a."period",a."heldOn"::text AS "heldOn",
    g."points"::text AS "points",a."maxPoints"::text AS "maxPoints",a."coefficient"::text AS "coefficient"
   FROM public."Grade" g JOIN public."Assessment" a ON a."organizationId"=g."organizationId" AND a."id"=g."assessmentId"
   JOIN public."Subject" s ON s."organizationId"=a."organizationId" AND s."id"=a."subjectId"
   WHERE g."organizationId"=\${context.organizationId}::uuid AND g."enrollmentId"=\${student.enrollmentId}::uuid AND a."status"='PUBLISHED'
   ORDER BY a."heldOn" DESC,a."title" LIMIT 100\`:Promise.resolve([]),
  student.enrollmentId&&student.schoolClassId&&student.academicYearId?tx.$queryRaw<Array<{id:string;weekday:number;startsAt:string;endsAt:string;subjectName:string;teacherName:string;roomName:string}>>\`SELECT t."id",t."weekday",to_char(t."startsAt",'HH24:MI') AS "startsAt",to_char(t."endsAt",'HH24:MI') AS "endsAt",
    s."name" AS "subjectName",concat(st."firstName",' ',st."lastName") AS "teacherName",room."name" AS "roomName"
   FROM public."TimetableSlot" t JOIN public."Subject" s ON s."organizationId"=t."organizationId" AND s."id"=t."subjectId"
   JOIN public."TeachingStaff" st ON st."organizationId"=t."organizationId" AND st."id"=t."teacherId"
   JOIN public."Classroom" room ON room."organizationId"=t."organizationId" AND room."id"=t."classroomId"
   WHERE t."organizationId"=\${context.organizationId}::uuid AND t."schoolClassId"=\${student.schoolClassId}::uuid AND t."academicYearId"=\${student.academicYearId}::uuid
   ORDER BY t."weekday",t."startsAt"\`:Promise.resolve([]),
 ]);
 return json(200,{student:{...student,attendance,reportCards,grades,timetable}});
};
export function createStudentPortalHandlers(auth:Pick<AuthHttpService,"authenticate">,database:TenantDatabase){
 return {summary:createTenantContextMiddleware(auth,database,summary),link:createTenantContextMiddleware(auth,database,requirePermissions(["student.update"],link)),unlink:createTenantContextMiddleware(auth,database,requirePermissions(["student.update"],unlink))};
}
