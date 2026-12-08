import type { TenantRequestContext, TenantRoute, TenantTransaction } from "./tenant-context.js";

export class PermissionConfigurationError extends Error {
  constructor() {
    super("Invalid permission configuration.");
    this.name = "PermissionConfigurationError";
  }
}

function permissionResponse(status: 403 | 503, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * Wraps a tenant-protected route with an all-of permission check.
 * Grants are resolved from persisted MembershipRole -> Role -> RolePermission
 * -> Permission relations inside the same tenant transaction. No role or
 * permission claim supplied by the browser is accepted.
 */
export function requirePermissions(
  requiredPermissions: readonly string[],
  route: TenantRoute,
): TenantRoute {
  const required = [...new Set(requiredPermissions)];
  if (
    required.length === 0 ||
    required.length > 50 ||
    required.some((key) => typeof key !== "string" || !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(key) || key.length > 100)
  ) {
    throw new PermissionConfigurationError();
  }
  Object.freeze(required);

  return async (
    request: Request,
    context: TenantRequestContext,
    transaction: TenantTransaction,
  ): Promise<Response> => {
    let rows: Array<{ grantedCount: number }>;
    try {
      rows = await transaction.$queryRaw<Array<{ grantedCount: number }>>`
        SELECT COUNT(DISTINCT permission."key")::int AS "grantedCount"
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
          AND permission."key" = ANY(${required}::text[])
      `;
      if (rows.length !== 1 || rows[0].grantedCount !== required.length) {
        return permissionResponse(403, "Permission insuffisante.");
      }
    } catch {
      // Authorization data errors fail closed; do not invoke the route.
      return permissionResponse(503, "Service temporairement indisponible.");
    }
    // Route failures must propagate to the tenant middleware and roll back.
    return route(request, context, transaction);
  };
}
