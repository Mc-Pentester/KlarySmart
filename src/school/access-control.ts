import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type JsonObject = Record<string, unknown>;
type MemberRow = { membershipId: string; userId: string; email: string; displayName: string; status: string; createdAt: Date | string; roles: string[]; roleIds: string[] };
type RoleRow = { id: string; key: string; name: string; permissions: string[]; memberCount: number };

const DIRECTION_PERMISSIONS = [
  "organization.read", "organization.update",
  "campus.read", "campus.create", "campus.update", "campus.delete",
  "student.read", "student.create", "student.update", "student.archive",
  "guardian.read", "guardian.create", "guardian.update",
  "staff.read", "staff.create", "staff.update",
  "staff.attendance.read", "staff.attendance.create", "staff.attendance.update",
  "staff.payroll.read", "staff.payroll.profile.manage", "staff.payroll.rules.manage", "staff.payroll.run", "staff.payroll.approve", "staff.payroll.settle",
  "class.read", "class.create", "class.update",
  "subject.read", "subject.create", "subject.update",
  "enrollment.read", "enrollment.create", "enrollment.update", "enrollment.withdraw",
  "attendance.read", "attendance.create", "attendance.update", "attendance.validate",
  "assessment.read", "assessment.create", "assessment.update",
  "grade.read", "grade.create", "grade.update", "grade.publish",
  "timetable.read", "timetable.create", "timetable.update", "timetable.delete",
  "academic_year.read", "academic_year.create", "academic_year.update", "academic_year.close",
  "fee.read", "fee.create", "fee.update",
  "payment.read", "payment.create", "payment.refund",
  "finance.read", "finance.account.manage", "invoice.read", "invoice.create", "expense.read", "expense.create",
  "report.academic.read", "report.academic.create", "report.academic.publish", "report.attendance.read", "report.financial.read", "report.export", "report.statistics.read",
  "user.read", "user.invite", "user.update", "user.suspend",
  "role.read", "role.create", "role.update", "role.assign", "audit.read",
  "announcement.read", "announcement.create", "announcement.publish",
  "notification.read", "notification.update",
  "message.read", "message.reply",
  "sync.read", "sync.push", "sync.pull",
] as const;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  try { return !!origin && new URL(origin).origin === origin && origin === new URL(request.url).origin; } catch { return false; }
}
async function readBody(request: Request): Promise<JsonObject | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type") ?? "") || !request.body) return null;
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try {
    while (true) { const part = await reader.read(); if (part.done) break; total += part.value.byteLength; if (total > 8192) { await reader.cancel(); return null; } chunks.push(part.value); }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
  } catch { return null; } finally { reader.releaseLock(); }
}
function uuid(value: unknown): value is string { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function roleId(request: Request): string | null { const m = new URL(request.url).pathname.match(/\/roles\/([0-9a-f-]{36})\/?$/i); return m && uuid(m[1]) ? m[1] : null; }
function memberId(request: Request): string | null { const m = new URL(request.url).pathname.match(/\/members\/([0-9a-f-]{36})(?:\/roles|\/suspend)?\/?$/i); return m && uuid(m[1]) ? m[1] : null; }

const listRoute: TenantRoute = async (_request, context, tx) => {
  const [members, roles, permissions] = await Promise.all([
    tx.$queryRaw<MemberRow[]> `
      SELECT m."id" AS "membershipId", u."id" AS "userId", u."email", u."displayName",
             m."status", m."createdAt",
             COALESCE(array_agg(DISTINCT r."name") FILTER (WHERE r."id" IS NOT NULL), ARRAY[]::text[]) AS "roles",
             COALESCE(array_agg(DISTINCT r."id"::text) FILTER (WHERE r."id" IS NOT NULL), ARRAY[]::text[]) AS "roleIds"
      FROM public."Membership" m
      JOIN public."User" u ON u."id" = m."userId"
      LEFT JOIN public."MembershipRole" mr ON mr."organizationId" = m."organizationId" AND mr."membershipId" = m."id"
      LEFT JOIN public."Role" r ON r."id" = mr."roleId"
      WHERE m."organizationId" = ${context.organizationId}::uuid
      GROUP BY m."id", u."id"
      ORDER BY u."displayName" ASC, u."email" ASC
    `,
    tx.$queryRaw<RoleRow[]> `
      SELECT r."id", r."key", r."name",
             COALESCE(array_agg(DISTINCT p."key") FILTER (WHERE p."id" IS NOT NULL), ARRAY[]::text[]) AS "permissions",
             COUNT(DISTINCT mr."membershipId")::int AS "memberCount"
      FROM public."Role" r
      LEFT JOIN public."RolePermission" rp ON rp."roleId" = r."id"
      LEFT JOIN public."Permission" p ON p."id" = rp."permissionId"
      LEFT JOIN public."MembershipRole" mr ON mr."roleId" = r."id" AND mr."organizationId" = ${context.organizationId}::uuid
      WHERE r."organizationId" = ${context.organizationId}::uuid OR r."organizationId" IS NULL
      GROUP BY r."id"
      ORDER BY r."organizationId" NULLS FIRST, r."name"
    `,
    tx.$queryRaw<Array<{ key: string; description: string }>> `
      SELECT "key", "description" FROM public."Permission" ORDER BY "key"
    `,
  ]);
  return json(200, { members, roles, permissions, invitation: { available: false, reason: "Le canal d’invitation par e-mail sécurisé n’est pas encore configuré. Aucun envoi fictif n’est effectué." } });
};

async function actorCanGrantPermissions(
  tx: Parameters<TenantRoute>[2],
  context: Parameters<TenantRoute>[1],
  permissions: readonly string[],
): Promise<boolean> {
  if (permissions.length === 0) return true;
  const rows = await tx.$queryRaw<Array<{ grantableCount: number }>>`
    SELECT COUNT(DISTINCT permission."key")::int AS "grantableCount"
    FROM public."MembershipRole" AS membership_role
    INNER JOIN public."Role" AS role
      ON role."id" = membership_role."roleId"
     AND (role."organizationId" IS NULL OR role."organizationId" = ${context.organizationId}::uuid)
    INNER JOIN public."RolePermission" AS role_permission
      ON role_permission."roleId" = role."id"
    INNER JOIN public."Permission" AS permission
      ON permission."id" = role_permission."permissionId"
    WHERE membership_role."organizationId" = ${context.organizationId}::uuid
      AND membership_role."membershipId" = ${context.membershipId}::uuid
      AND permission."key" = ANY(${[...permissions]}::text[])
  `;
  return rows.length === 1 && rows[0].grantableCount === permissions.length;
}

const createRoleRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readBody(request);
  if (!body || Object.keys(body).sort().join(",") !== "name,permissions" || typeof body.name !== "string" || !Array.isArray(body.permissions)) return json(400, { error: "Données du rôle invalides." });
  const name = body.name.trim();
  const permissions = [...new Set(body.permissions)];
  if (name.length < 2 || name.length > 80 || permissions.length < 1 || permissions.length > 100 || permissions.some((p) => typeof p !== "string" || !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(p))) return json(400, { error: "Nom ou permissions invalides." });
  const valid = await tx.$queryRaw<Array<{ key: string }>>`SELECT "key" FROM public."Permission" WHERE "key" = ANY(${permissions}::text[])`;
  if (valid.length !== permissions.length) return json(400, { error: "Une ou plusieurs permissions ne figurent pas au catalogue officiel." });
  if (!(await actorCanGrantPermissions(tx, context, permissions))) return json(403, { error: "Vous ne pouvez attribuer que les permissions que vous détenez déjà." });
  const id = randomUUID(); const key = `school_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
  await tx.$executeRaw!`
    INSERT INTO public."Role" ("id", "organizationId", "scopeOrganizationId", "key", "name")
    VALUES (${id}::uuid, ${context.organizationId}::uuid, ${context.organizationId}::uuid, ${key}, ${name})
  `;
  await tx.$executeRaw!`
    INSERT INTO public."RolePermission" ("roleId", "permissionId")
    SELECT ${id}::uuid, p."id" FROM public."Permission" p WHERE p."key" = ANY(${permissions}::text[])
  `;
  await tx.$executeRaw!`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'role.created','Role',${id},jsonb_build_object('name',${name}))`;
  return json(201, { role: { id, key, name, permissions } });
};

const updateRoleRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "PATCH" || !sameOrigin(request)) return json(request.method !== "PATCH" ? 405 : 403, { error: "Requête non autorisée." });
  const id = roleId(request); const body = await readBody(request);
  if (!id || !body || Object.keys(body).sort().join(",") !== "name,permissions" || typeof body.name !== "string" || !Array.isArray(body.permissions)) return json(400, { error: "Données invalides." });
  const name = body.name.trim(); const permissions = [...new Set(body.permissions)];
  if (name.length < 2 || name.length > 80 || permissions.length < 1 || permissions.length > 100 || permissions.some((p) => typeof p !== "string" || p.length > 100 || !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(p))) return json(400, { error: "Nom ou permissions invalides." });
  await tx.$queryRaw`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${context.organizationId}, 0))) AS advisory_lock`;
  const existing = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."Role" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid FOR UPDATE`;
  if (!existing.length) return json(404, { error: "Rôle local introuvable. Les rôles globaux sont en lecture seule." });
  const valid = await tx.$queryRaw<Array<{ key: string }>>`SELECT "key" FROM public."Permission" WHERE "key" = ANY(${permissions}::text[])`;
  if (valid.length !== permissions.length) return json(400, { error: "Permission inconnue." });
  if (!(await actorCanGrantPermissions(tx, context, permissions))) return json(403, { error: "Vous ne pouvez attribuer que les permissions que vous détenez déjà." });
  const roleIsAdmin = await tx.$queryRaw<Array<{ admin: boolean }>>`SELECT EXISTS (SELECT 1 FROM public."RolePermission" rp JOIN public."Permission" p ON p."id"=rp."permissionId WHERE rp."roleId"=${id}::uuid AND p."key" IN ('user.read','role.assign')) AS admin`;
  if (roleIsAdmin[0]?.admin && (!permissions.includes("user.read") || !permissions.includes("role.assign"))) {
    const affected = await tx.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(DISTINCT m."id")::int AS count
      FROM public."Membership" m
      JOIN public."MembershipRole" current_mr ON current_mr."organizationId"=m."organizationId" AND current_mr."membershipId"=m."id" AND current_mr."roleId"=${id}::uuid
      WHERE m."organizationId"=${context.organizationId}::uuid AND m."status"='ACTIVE'
        AND NOT EXISTS (
          SELECT 1 FROM public."MembershipRole" other_mr
          JOIN public."RolePermission" other_rp ON other_rp."roleId"=other_mr."roleId"
          JOIN public."Permission" other_p ON other_p."id"=other_rp."permissionId"
          WHERE other_mr."organizationId"=m."organizationId" AND other_mr."membershipId"=m."id"
            AND other_mr."roleId"<>${id}::uuid AND other_p."key" IN ('user.read','role.assign')
          GROUP BY other_mr."membershipId" HAVING COUNT(DISTINCT other_p."key")=2
        )
    `;
    if ((affected[0]?.count ?? 0) > 0) return json(409, { error: "Ce rôle est nécessaire à un administrateur actif. Attribuez d’abord un autre rôle administratif." });
  }
  await tx.$executeRaw!`UPDATE public."Role" SET "name"=${name} WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid`;
  await tx.$executeRaw!`DELETE FROM public."RolePermission" WHERE "roleId"=${id}::uuid`;
  await tx.$executeRaw!`INSERT INTO public."RolePermission" ("roleId","permissionId") SELECT ${id}::uuid,p."id" FROM public."Permission" p WHERE p."key"=ANY(${permissions}::text[])`;
  await tx.$executeRaw!`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'role.updated','Role',${id},jsonb_build_object('name',${name}))`;
  return json(200, { role: { id, name, permissions } });
};

const assignRoleRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const id = memberId(request); const body = await readBody(request);
  if (!id || !body || Object.keys(body).sort().join(",") !== "roleId" || !uuid(body.roleId)) return json(400, { error: "Affectation invalide." });
  await tx.$queryRaw`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${context.organizationId}, 0))) AS advisory_lock`;
  const member = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status" FROM public."Membership" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid FOR UPDATE`;
  const role = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."Role" WHERE "id"=${body.roleId}::uuid AND ("organizationId"=${context.organizationId}::uuid OR "organizationId" IS NULL)`;
  if (!member.length || !role.length) return json(404, { error: "Membre ou rôle introuvable dans cet établissement." });
  if (!["ACTIVE", "INVITED"].includes(member[0].status)) return json(409, { error: "Un rôle ne peut être attribué qu’à un membre actif ou invité." });
  const rolePermissions = await tx.$queryRaw<Array<{ key: string }>>`SELECT p."key" FROM public."RolePermission" rp INNER JOIN public."Permission" p ON p."id"=rp."permissionId" WHERE rp."roleId"=${body.roleId}::uuid`;
  if (!(await actorCanGrantPermissions(tx, context, rolePermissions.map((permission) => permission.key)))) return json(403, { error: "Vous ne pouvez affecter que des rôles dont toutes les permissions vous sont déjà accordées." });
  const inserted = await tx.$queryRaw<Array<{ roleId: string }>>`INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId","roleScopeOrganizationId") SELECT ${context.organizationId}::uuid,${id}::uuid,r."id",r."scopeOrganizationId" FROM public."Role" r WHERE r."id"=${body.roleId}::uuid ON CONFLICT DO NOTHING RETURNING "roleId"`;
  if (inserted.length > 0) {
    await tx.$executeRaw!`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'membership.role_assigned','Membership',${id},jsonb_build_object('roleId',${body.roleId}))`;
  }
  return json(200, { assigned: inserted.length > 0, unchanged: inserted.length === 0 });
};

const unassignRoleRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "DELETE" || !sameOrigin(request)) return json(request.method !== "DELETE" ? 405 : 403, { error: "Requête non autorisée." });
  const id = memberId(request); const body = await readBody(request);
  if (!id || !body || Object.keys(body).sort().join(",") !== "roleId" || !uuid(body.roleId)) return json(400, { error: "Retrait de rôle invalide." });
  await tx.$queryRaw`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${context.organizationId}, 0))) AS advisory_lock`;
  const member = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status" FROM public."Membership" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid FOR UPDATE`;
  if (!member.length) return json(404, { error: "Membre introuvable." });
  const assigned = await tx.$queryRaw<Array<{ id: string }>>`SELECT "roleId" AS id FROM public."MembershipRole" WHERE "organizationId"=${context.organizationId}::uuid AND "membershipId"=${id}::uuid AND "roleId"=${body.roleId}::uuid`;
  if (!assigned.length) return json(404, { error: "Ce rôle n’est pas affecté à ce membre." });
  const role = await tx.$queryRaw<Array<{ admin: boolean }>>`
    SELECT EXISTS(SELECT 1 FROM public."RolePermission" rp JOIN public."Permission" p ON p."id"=rp."permissionId
    WHERE rp."roleId"=${body.roleId}::uuid AND p."key" IN ('user.read','role.assign')) AS admin
  `;
  if (role[0]?.admin && member[0].status === "ACTIVE") {
    const remainingAdmin = await tx.$queryRaw<Array<{ permissionCount: number }>>`
      SELECT COUNT(DISTINCT p."key")::int AS "permissionCount"
      FROM public."MembershipRole" mr
      JOIN public."RolePermission" rp ON rp."roleId"=mr."roleId"
      JOIN public."Permission" p ON p."id"=rp."permissionId"
      WHERE mr."organizationId"=${context.organizationId}::uuid
        AND mr."membershipId"=${id}::uuid
        AND mr."roleId"<>${body.roleId}::uuid
        AND p."key" IN ('user.read','role.assign')
    `;
    const retainsAdmin = remainingAdmin[0]?.permissionCount === 2;
    if (!retainsAdmin) {
      const admins = await tx.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count FROM (
          SELECT m."id" FROM public."Membership" m
          JOIN public."MembershipRole" mr ON mr."organizationId"=m."organizationId" AND mr."membershipId"=m."id"
          JOIN public."RolePermission" rp ON rp."roleId"=mr."roleId"
          JOIN public."Permission" p ON p."id"=rp."permissionId"
          WHERE m."organizationId"=${context.organizationId}::uuid AND m."status"='ACTIVE'
          GROUP BY m."id" HAVING COUNT(DISTINCT p."key") FILTER (WHERE p."key" IN ('user.read','role.assign'))=2
        ) active_admins
      `;
      if ((admins[0]?.count ?? 0) <= 1) return json(409, { error: "Impossible de retirer le dernier accès administrateur actif." });
    }
  }
  await tx.$executeRaw!`DELETE FROM public."MembershipRole" WHERE "organizationId"=${context.organizationId}::uuid AND "membershipId"=${id}::uuid AND "roleId"=${body.roleId}::uuid`;
  await tx.$executeRaw!`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'membership.role_removed','Membership',${id},jsonb_build_object('roleId',${body.roleId}))`;
  return json(200, { removed: true });
};

function memberStatusRoute(allowedStatus: "ACTIVE" | "SUSPENDED"): TenantRoute {
  return async (request, context, tx) => {
  if (request.method !== "PATCH" || !sameOrigin(request)) return json(request.method !== "PATCH" ? 405 : 403, { error: "Requête non autorisée." });
  const id = memberId(request); const body = await readBody(request);
  if (!id || !body || Object.keys(body).sort().join(",") !== "status" || body.status !== allowedStatus) return json(400, { error: "Statut invalide." });
  await tx.$queryRaw`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${context.organizationId}, 0))) AS advisory_lock`;
  const rows = await tx.$queryRaw<Array<{ id: string; status: string }>>`SELECT "id","status" FROM public."Membership" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid FOR UPDATE`;
  if (!rows.length) return json(404, { error: "Membre introuvable." });
  if (id === context.membershipId && body.status === "SUSPENDED") return json(409, { error: "Vous ne pouvez pas suspendre votre propre accès." });
  const currentStatus = rows[0].status;
  const validTransition =
    (currentStatus === "ACTIVE" && body.status === "SUSPENDED") ||
    (currentStatus === "SUSPENDED" && body.status === "ACTIVE");
  if (!validTransition) {
    return json(409, { error: "Transition de statut interdite. Seules les transitions ACTIVE → SUSPENDED et SUSPENDED → ACTIVE sont autorisées." });
  }
  if (currentStatus === "ACTIVE" && body.status === "SUSPENDED") {
    const activeAdmins = await tx.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count FROM (
        SELECT m."id"
        FROM public."Membership" m
        JOIN public."MembershipRole" mr ON mr."organizationId"=m."organizationId" AND mr."membershipId"=m."id"
        JOIN public."RolePermission" rp ON rp."roleId"=mr."roleId"
        JOIN public."Permission" p ON p."id"=rp."permissionId"
        WHERE m."organizationId"=${context.organizationId}::uuid AND m."status"='ACTIVE'
        GROUP BY m."id"
        HAVING COUNT(DISTINCT p."key") FILTER (WHERE p."key" IN ('user.read','role.assign'))=2
      ) active_admins
    `;
    const targetAdmin = await tx.$queryRaw<Array<{ permissionCount: number }>>`
      SELECT COUNT(DISTINCT p."key")::int AS "permissionCount"
      FROM public."MembershipRole" mr
      JOIN public."RolePermission" rp ON rp."roleId"=mr."roleId"
      JOIN public."Permission" p ON p."id"=rp."permissionId"
      WHERE mr."organizationId"=${context.organizationId}::uuid
        AND mr."membershipId"=${id}::uuid
        AND p."key" IN ('user.read','role.assign')
    `;
    if (targetAdmin[0]?.permissionCount === 2 && (activeAdmins[0]?.count ?? 0) <= 1) return json(409, { error: "Impossible de suspendre le dernier administrateur actif." });
  }
  await tx.$executeRaw!`UPDATE public."Membership" SET "status"=${body.status}::"MembershipStatus" WHERE "id"=${id}::uuid AND "organizationId"=${context.organizationId}::uuid`;
  await tx.$executeRaw!`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'membership.status_changed','Membership',${id},jsonb_build_object('status',${body.status}))`;
  return json(200, { membershipId: id, status: body.status });
  };
}

const bootstrapRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readBody(request);
  if (!body || Object.keys(body).length !== 0) return json(400, { error: "Corps invalide." });
  await tx.$queryRaw`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${context.organizationId}, 0))) AS advisory_lock`;
  const active = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."Membership" WHERE "organizationId"=${context.organizationId}::uuid AND "status"='ACTIVE' ORDER BY "id" FOR UPDATE`;
  const assigned = await tx.$queryRaw<Array<{ count: number }>>`SELECT COUNT(*)::int AS count FROM public."MembershipRole" WHERE "organizationId"=${context.organizationId}::uuid`;
  if (active.length !== 1 || active[0].id !== context.membershipId || (assigned[0]?.count ?? 0) !== 0) return json(409, { error: "L’initialisation Direction n’est possible que pour l’unique membre actif d’un établissement sans rôle déjà attribué." });
  const existing = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM public."Role" WHERE "organizationId"=${context.organizationId}::uuid AND "key"='direction' FOR UPDATE`;
  const id = existing[0]?.id ?? randomUUID();
  if (!existing.length) await tx.$executeRaw!`INSERT INTO public."Role" ("id","organizationId","scopeOrganizationId","key","name") VALUES (${id}::uuid,${context.organizationId}::uuid,${context.organizationId}::uuid,'direction','Direction')`;
  await tx.$executeRaw!`INSERT INTO public."RolePermission" ("roleId","permissionId") SELECT ${id}::uuid,p."id" FROM public."Permission" p WHERE p."key"=ANY(${[...DIRECTION_PERMISSIONS]}::text[]) ON CONFLICT DO NOTHING`;
  await tx.$executeRaw!`INSERT INTO public."MembershipRole" ("organizationId","membershipId","roleId","roleScopeOrganizationId") VALUES (${context.organizationId}::uuid,${context.membershipId}::uuid,${id}::uuid,${context.organizationId}::uuid)`;
  await tx.$executeRaw!`INSERT INTO public."AuditEvent" ("id","organizationId","actorUserId","action","entityType","entityId","metadata") VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,'organization.initial_direction_bootstrapped','Role',${id},'{}'::jsonb)`;
  return json(201, { role: { id, key: "direction", name: "Direction", permissions: [...DIRECTION_PERMISSIONS] } });
};

export function createAccessControlHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  const protect = (permission: string, route: TenantRoute) => createTenantContextMiddleware(auth, database, requirePermissions([permission], route));
  return {
    list: createTenantContextMiddleware(auth, database, requirePermissions(["user.read", "role.read"], listRoute)),
    createRole: protect("role.create", createRoleRoute),
    updateRole: protect("role.update", updateRoleRoute),
    assignRole: protect("role.assign", assignRoleRoute),
    unassignRole: protect("role.assign", unassignRoleRoute),
    updateMember: protect("user.update", memberStatusRoute("ACTIVE")),
    suspendMember: protect("user.suspend", memberStatusRoute("SUSPENDED")),
    bootstrap: createTenantContextMiddleware(auth, database, bootstrapRoute),
  };
}
