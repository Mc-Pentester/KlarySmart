import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type Body = Record<string, unknown>;
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  try { return !!origin && origin === new URL(origin).origin && origin === new URL(request.url).origin; } catch { return false; }
}
async function body(request: Request): Promise<Body | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type") ?? "") || !request.body) return null;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return null;
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Body : null;
  } catch { return null; }
}

const linkRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const input = await body(request);
  if (!input || Object.keys(input).sort().join(",") !== "guardianId,userId" || !uuid(input.guardianId) || !uuid(input.userId)) return json(400, { error: "Identifiants invalides." });
  const [guardian, member] = await Promise.all([
    tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."Guardian" WHERE "id"=${input.guardianId}::uuid AND "organizationId"=${context.organizationId}::uuid`,
    tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."Membership" WHERE "userId"=${input.userId}::uuid AND "organizationId"=${context.organizationId}::uuid AND "status"='ACTIVE'`,
  ]);
  if (!guardian.length || !member.length) return json(404, { error: "Responsable ou compte actif introuvable dans cet établissement." });
  const id = randomUUID();
  await tx.$queryRaw`INSERT INTO public."ParentPortalLink" ("id","organizationId","guardianId","userId","createdByUserId","status","revokedAt")
    VALUES (${id}::uuid,${context.organizationId}::uuid,${input.guardianId}::uuid,${input.userId}::uuid,${context.userId}::uuid,'ACTIVE',NULL)
    ON CONFLICT ("organizationId","guardianId","userId") DO UPDATE SET "status"='ACTIVE',"revokedAt"=NULL,"updatedAt"=now()`;
  await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'parent_portal.linked','Guardian',${input.guardianId},jsonb_build_object('userId',${input.userId}))`;
  return json(201, { linked: true });
};

const unlinkRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "DELETE" || !sameOrigin(request)) return json(request.method !== "DELETE" ? 405 : 403, { error: "Requête non autorisée." });
  const input = await body(request);
  if (!input || Object.keys(input).sort().join(",") !== "guardianId,userId" || !uuid(input.guardianId) || !uuid(input.userId)) return json(400, { error: "Identifiants invalides." });
  const changed = await tx.$queryRaw<Array<{ id: string }>>`UPDATE public."ParentPortalLink"
    SET "status"='REVOKED',"revokedAt"=now(),"updatedAt"=now()
    WHERE "organizationId"=${context.organizationId}::uuid AND "guardianId"=${input.guardianId}::uuid
      AND "userId"=${input.userId}::uuid AND "status"='ACTIVE' RETURNING "id"`;
  if (!changed.length) return json(404, { error: "Rattachement actif introuvable." });
  await tx.$queryRaw`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'parent_portal.revoked','Guardian',${input.guardianId},jsonb_build_object('userId',${input.userId}))`;
  return json(200, { revoked: true });
};

const portalUsersRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "GET") return json(405, { error: "Méthode non autorisée." });
  const guardianId = new URL(request.url).searchParams.get("guardianId");
  if (!uuid(guardianId)) return json(400, { error: "Identifiant du responsable invalide." });
  const guardian = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."Guardian" WHERE "id"=${guardianId}::uuid AND "organizationId"=${context.organizationId}::uuid`;
  if (!guardian.length) return json(404, { error: "Responsable introuvable dans cet établissement." });
  const [eligibleUsers, links] = await Promise.all([
    tx.$queryRaw<Array<{ userId: string; email: string; displayName: string }>>`
      SELECT u."id" AS "userId",u."email",u."displayName"
      FROM public."Membership" m JOIN public."User" u ON u."id"=m."userId"
      WHERE m."organizationId"=${context.organizationId}::uuid AND m."status"='ACTIVE'
      ORDER BY u."displayName",u."email"
    `,
    tx.$queryRaw<Array<{ userId: string; email: string; displayName: string; status: string; createdAt: Date | string; revokedAt: Date | string | null }>>`
      SELECT l."userId",u."email",u."displayName",l."status",l."createdAt",l."revokedAt"
      FROM public."ParentPortalLink" l JOIN public."User" u ON u."id"=l."userId"
      WHERE l."organizationId"=${context.organizationId}::uuid AND l."guardianId"=${guardianId}::uuid
      ORDER BY l."createdAt" DESC
    `,
  ]);
  return json(200, { users: eligibleUsers, links });
};

const summaryRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "GET") return json(405, { error: "Méthode non autorisée." });
  const children = await tx.$queryRaw<Array<{ studentId: string; firstName: string; lastName: string; admissionNumber: string; enrollmentId: string | null; schoolClassId: string | null; academicYearId: string | null; className: string | null; academicYear: string | null }>>`
    SELECT DISTINCT s."id" AS "studentId",s."firstName",s."lastName",s."admissionNumber",
      e."id" AS "enrollmentId",e."schoolClassId",e."academicYearId",cl."name" AS "className",ay."name" AS "academicYear"
    FROM public."ParentPortalLink" l
    JOIN public."StudentGuardian" sg ON sg."organizationId"=l."organizationId" AND sg."guardianId"=l."guardianId"
    JOIN public."Student" s ON s."organizationId"=sg."organizationId" AND s."id"=sg."studentId" AND s."deletedAt" IS NULL
    LEFT JOIN public."StudentEnrollment" e ON e."organizationId"=s."organizationId" AND e."studentId"=s."id" AND e."status"='ACTIVE'
    LEFT JOIN public."AcademicYear" ay ON ay."organizationId"=e."organizationId" AND ay."id"=e."academicYearId" AND ay."status"='ACTIVE'
    LEFT JOIN public."SchoolClass" cl ON cl."organizationId"=e."organizationId" AND cl."id"=e."schoolClassId"
    WHERE l."organizationId"=${context.organizationId}::uuid AND l."userId"=${context.userId}::uuid AND l."status"='ACTIVE'
    ORDER BY s."lastName",s."firstName"
  `;
  const result = [];
  for (const child of children) {
    const [attendance, reportCards, grades, timetable, invoices, payments, financeTotals] = await Promise.all([
      child.enrollmentId ? tx.$queryRaw<Array<{ date: string; status: string; reason: string | null }>>`
        SELECT "attendanceDate"::text AS "date","status","reason" FROM public."AttendanceRecord"
        WHERE "organizationId"=${context.organizationId}::uuid AND "enrollmentId"=${child.enrollmentId}::uuid
        ORDER BY "attendanceDate" DESC LIMIT 20
      ` : Promise.resolve([]),
      child.enrollmentId ? tx.$queryRaw<Array<{ id: string; period: string; issuedAt: Date | string }>>`
        SELECT "id","period","issuedAt" FROM public."ReportCard"
        WHERE "organizationId"=${context.organizationId}::uuid AND "enrollmentId"=${child.enrollmentId}::uuid AND "status"='ISSUED'
        ORDER BY "issuedAt" DESC
      ` : Promise.resolve([]),
      child.enrollmentId ? tx.$queryRaw<Array<{ assessmentTitle: string; subjectName: string; period: string; heldOn: string; points: string; maxPoints: string; coefficient: string }>>`
        SELECT a."title" AS "assessmentTitle",s."name" AS "subjectName",a."period",a."heldOn"::text AS "heldOn",
          g."points"::text AS "points",a."maxPoints"::text AS "maxPoints",a."coefficient"::text AS "coefficient"
        FROM public."Grade" g
        JOIN public."Assessment" a ON a."organizationId"=g."organizationId" AND a."id"=g."assessmentId"
        JOIN public."Subject" s ON s."organizationId"=a."organizationId" AND s."id"=a."subjectId"
        WHERE g."organizationId"=${context.organizationId}::uuid
          AND g."enrollmentId"=${child.enrollmentId}::uuid AND a."status"='PUBLISHED'
        ORDER BY a."heldOn" DESC,a."title" LIMIT 100
      ` : Promise.resolve([]),
      child.enrollmentId && child.schoolClassId && child.academicYearId ? tx.$queryRaw<Array<{ id: string; weekday: number; startsAt: string; endsAt: string; subjectName: string; teacherName: string; roomName: string }>>`
        SELECT t."id",t."weekday",to_char(t."startsAt",'HH24:MI') AS "startsAt",to_char(t."endsAt",'HH24:MI') AS "endsAt",
          s."name" AS "subjectName",concat(st."firstName",' ',st."lastName") AS "teacherName",room."name" AS "roomName"
        FROM public."TimetableSlot" t
        JOIN public."AcademicYear" ay ON ay."organizationId"=t."organizationId" AND ay."id"=t."academicYearId" AND ay."status"='ACTIVE'
        JOIN public."Subject" s ON s."organizationId"=t."organizationId" AND s."id"=t."subjectId"
        JOIN public."TeachingStaff" st ON st."organizationId"=t."organizationId" AND st."id"=t."teacherId"
        JOIN public."Classroom" room ON room."organizationId"=t."organizationId" AND room."id"=t."classroomId"
        WHERE t."organizationId"=${context.organizationId}::uuid
          AND t."schoolClassId"=${child.schoolClassId}::uuid AND t."academicYearId"=${child.academicYearId}::uuid
        ORDER BY t."weekday",t."startsAt"
      ` : Promise.resolve([]),
      child.enrollmentId ? tx.$queryRaw<Array<{ id: string; invoiceNumber: string; feeName: string; amount: string; currency: string; dueDate: string | null; status: string; paid: string; balance: string }>>`
        SELECT i."id",i."invoiceNumber",f."name" AS "feeName",i."amount"::text AS "amount",i."currency",
          i."dueDate"::text AS "dueDate",i."status",
          COALESCE(p."paid",0)::text AS "paid",(i."amount"-COALESCE(p."paid",0))::text AS "balance"
        FROM public."StudentInvoice" i
        JOIN public."SchoolFee" f ON f."organizationId"=i."organizationId" AND f."id"=i."feeId"
        LEFT JOIN LATERAL (SELECT SUM(sp."amount") AS "paid" FROM public."SchoolPayment" sp
          WHERE sp."organizationId"=i."organizationId" AND sp."invoiceId"=i."id") p ON true
        WHERE i."organizationId"=${context.organizationId}::uuid AND i."enrollmentId"=${child.enrollmentId}::uuid AND i."status"<>'VOID'
        ORDER BY i."dueDate" NULLS LAST,i."createdAt" DESC
      ` : Promise.resolve([]),
      child.enrollmentId ? tx.$queryRaw<Array<{ id: string; receiptNumber: string; amount: string; currency: string; method: string; receivedAt: Date | string; invoiceNumber: string }>>`
        SELECT p."id",p."receiptNumber",p."amount"::text AS "amount",p."currency",p."method",p."receivedAt",i."invoiceNumber"
        FROM public."SchoolPayment" p
        JOIN public."StudentInvoice" i ON i."organizationId"=p."organizationId" AND i."id"=p."invoiceId"
        WHERE p."organizationId"=${context.organizationId}::uuid AND i."enrollmentId"=${child.enrollmentId}::uuid AND i."status"<>'VOID'
        ORDER BY p."receivedAt" DESC LIMIT 30
      ` : Promise.resolve([]),
      child.enrollmentId ? tx.$queryRaw<Array<{ currency: string; invoiceCount: number; billed: string; paid: string; balance: string }>>`
        SELECT i."currency",COUNT(*)::int AS "invoiceCount",SUM(i."amount")::text AS "billed",
          SUM(COALESCE(p."paid",0))::text AS "paid",SUM(i."amount"-COALESCE(p."paid",0))::text AS "balance"
        FROM public."StudentInvoice" i
        LEFT JOIN LATERAL (SELECT SUM(sp."amount") AS "paid" FROM public."SchoolPayment" sp
          WHERE sp."organizationId"=i."organizationId" AND sp."invoiceId"=i."id") p ON true
        WHERE i."organizationId"=${context.organizationId}::uuid AND i."enrollmentId"=${child.enrollmentId}::uuid AND i."status"<>'VOID'
        GROUP BY i."currency" ORDER BY i."currency"
      ` : Promise.resolve([]),
    ]);
    result.push({ ...child, attendance, reportCards, grades, timetable, invoices, payments, financeTotals });
  }
  return json(200, { children: result });
};

export function createParentPortalHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  return {
    summary: createTenantContextMiddleware(auth, database, summaryRoute),
    portalUsers: createTenantContextMiddleware(auth, database, requirePermissions(["guardian.update", "user.read"], portalUsersRoute)),
    link: createTenantContextMiddleware(auth, database, requirePermissions(["guardian.update"], linkRoute)),
    unlink: createTenantContextMiddleware(auth, database, requirePermissions(["guardian.update"], unlinkRoute)),
  };
}
