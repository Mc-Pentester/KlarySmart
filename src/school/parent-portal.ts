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

const summaryRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "GET") return json(405, { error: "Méthode non autorisée." });
  const children = await tx.$queryRaw<Array<{ studentId: string; firstName: string; lastName: string; admissionNumber: string; enrollmentId: string | null; className: string | null; academicYear: string | null }>>`
    SELECT DISTINCT s."id" AS "studentId",s."firstName",s."lastName",s."admissionNumber",
      e."id" AS "enrollmentId",cl."name" AS "className",ay."name" AS "academicYear"
    FROM public."ParentPortalLink" l
    JOIN public."StudentGuardian" sg ON sg."organizationId"=l."organizationId" AND sg."guardianId"=l."guardianId"
    JOIN public."Student" s ON s."organizationId"=sg."organizationId" AND s."id"=sg."studentId"
    LEFT JOIN public."StudentEnrollment" e ON e."organizationId"=s."organizationId" AND e."studentId"=s."id" AND e."status"='ACTIVE'
    LEFT JOIN public."SchoolClass" cl ON cl."organizationId"=e."organizationId" AND cl."id"=e."schoolClassId"
    LEFT JOIN public."AcademicYear" ay ON ay."organizationId"=e."organizationId" AND ay."id"=e."academicYearId"
    WHERE l."organizationId"=${context.organizationId}::uuid AND l."userId"=${context.userId}::uuid AND l."status"='ACTIVE'
    ORDER BY s."lastName",s."firstName"
  `;
  const result = [];
  for (const child of children) {
    const [attendance, reportCards] = await Promise.all([
      child.enrollmentId ? tx.$queryRaw<Array<{ date: string; status: string; reason: string | null }>>`
        SELECT "attendanceDate"::text AS "date","status","reason" FROM public."AttendanceRecord"
        WHERE "organizationId"=${context.organizationId}::uuid AND "enrollmentId"=${child.enrollmentId}::uuid
        ORDER BY "attendanceDate" DESC LIMIT 20
      ` : Promise.resolve([]),
      child.enrollmentId ? tx.$queryRaw<Array<{ id: string; period: string; issuedAt: Date | string; snapshot: unknown }>>`
        SELECT "id","period","issuedAt","snapshot" FROM public."ReportCard"
        WHERE "organizationId"=${context.organizationId}::uuid AND "enrollmentId"=${child.enrollmentId}::uuid AND "status"='ISSUED'
        ORDER BY "issuedAt" DESC
      ` : Promise.resolve([]),
    ]);
    result.push({ ...child, attendance, reportCards });
  }
  return json(200, { children: result });
};

export function createParentPortalHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  return {
    summary: createTenantContextMiddleware(auth, database, summaryRoute),
    link: createTenantContextMiddleware(auth, database, requirePermissions(["guardian.update"], linkRoute)),
    unlink: createTenantContextMiddleware(auth, database, requirePermissions(["guardian.update"], unlinkRoute)),
  };
}
