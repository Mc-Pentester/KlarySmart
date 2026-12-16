import type { AuthHttpService } from "./http.js";
import { readSessionCookie } from "./http.js";
import type { AuthPrincipal } from "./service.js";

export interface TenantTransaction {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  $executeRaw?(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
}

export interface TenantDatabase {
  $transaction<T>(
    callback: (transaction: TenantTransaction) => Promise<T>,
    options?: { maxWait?: number; timeout?: number; isolationLevel?: "ReadCommitted" | "RepeatableRead" | "Serializable" },
  ): Promise<T>;
}

export interface TenantRequestContext {
  readonly userId: string;
  readonly organizationId: string;
  readonly membershipId: string;
  readonly sessionId: string;
}

export type TenantRoute = (
  request: Request,
  context: TenantRequestContext,
  transaction: TenantTransaction,
) => Promise<Response>;

export interface TenantContextOptions {
  transactionTimeoutMs?: number;
  transactionMaxWaitMs?: number;
}

function logTenantDependencyFailure(stage: string, error: unknown): void {
  const details =
    typeof error === "object" && error !== null
      ? error as { name?: unknown; code?: unknown; meta?: { code?: unknown } }
      : {};
  const errorName =
    typeof details.name === "string" && (details.name === "Error" || /^[A-Za-z][A-Za-z0-9]*Error$/.test(details.name))
      ? details.name.slice(0, 80)
      : "UnknownError";
  const prismaCode =
    typeof details.code === "string" && /^P\d{4}$/.test(details.code)
      ? details.code
      : undefined;
  const databaseCode =
    typeof details.meta?.code === "string" && /^[A-Z0-9]{5}$/.test(details.meta.code)
      ? details.meta.code
      : undefined;

  // Never log tokens, request bodies, SQL parameters, or raw database messages.
  console.error("[KlarySmart tenant]", {
    event: "dependency_failure",
    stage,
    errorName,
    ...(prismaCode ? { prismaCode } : {}),
    ...(databaseCode ? { databaseCode } : {}),
  });
}

function errorResponse(status: 401 | 503, message: string): Response {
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

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function contextFromPrincipal(principal: AuthPrincipal): TenantRequestContext | null {
  if (![principal.userId, principal.organizationId, principal.membershipId, principal.sessionId].every(isUuid)) {
    return null;
  }
  return Object.freeze({
    userId: principal.userId,
    organizationId: principal.organizationId,
    membershipId: principal.membershipId,
    sessionId: principal.sessionId,
  });
}

/**
 * Validates the opaque cookie using the auth service, then opens one database
 * transaction, sets transaction-local tenant claims, and rechecks the active
 * membership and organization under the runtime role before invoking the route.
 *
 * The request body and URL are never used to select the tenant.
 */
export function createTenantContextMiddleware(
  auth: Pick<AuthHttpService, "authenticate">,
  database: TenantDatabase,
  route: TenantRoute,
  options: TenantContextOptions = {},
): (request: Request) => Promise<Response> {
  const transactionTimeoutMs = options.transactionTimeoutMs ?? 10_000;
  const transactionMaxWaitMs = options.transactionMaxWaitMs ?? 2_000;
  if (!Number.isInteger(transactionTimeoutMs) || transactionTimeoutMs < 1 || transactionTimeoutMs > 60_000) {
    throw new Error("Invalid tenant transaction timeout.");
  }
  if (!Number.isInteger(transactionMaxWaitMs) || transactionMaxWaitMs < 1 || transactionMaxWaitMs > 30_000) {
    throw new Error("Invalid tenant transaction max wait.");
  }

  return async (request: Request): Promise<Response> => {
    const token = readSessionCookie(request.headers.get("Cookie"));
    if (!token) return errorResponse(401, "Authentification requise.");

    let principal: AuthPrincipal | null;
    try {
      principal = await auth.authenticate(token);
    } catch (error) {
      logTenantDependencyFailure("session_authentication", error);
      return errorResponse(503, "Service temporairement indisponible.");
    }
    if (!principal) return errorResponse(401, "Session invalide ou expirée.");

    const context = contextFromPrincipal(principal);
    if (!context) return errorResponse(401, "Session invalide.");

    try {
      const response = await database.$transaction(async (transaction) => {
        // true = transaction-local; pooled connections cannot retain this tenant.
        await transaction.$queryRaw<Array<{ organizationId: string }>>`
          SELECT
            set_config('app.current_organization_id', ${context.organizationId}, true),
            set_config('app.current_user_id', ${context.userId}, true),
            set_config('app.current_membership_id', ${context.membershipId}, true),
            set_config('app.current_session_id', ${context.sessionId}, true)
        `;

        // Recheck membership/org after setting the tenant GUC. RLS limits this
        // lookup to the tenant claim; the IDs themselves came from the DB session.
        const memberships = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT m."id"
          FROM public."Membership" AS m
          INNER JOIN public."Organization" AS o
            ON o."id" = m."organizationId"
          WHERE m."id" = ${context.membershipId}::uuid
            AND m."organizationId" = ${context.organizationId}::uuid
            AND m."userId" = ${context.userId}::uuid
            AND m."status" = 'ACTIVE'
            AND o."status" = 'ACTIVE'
          LIMIT 1
        `;
        if (memberships.length !== 1) {
          return errorResponse(401, "Adhésion ou établissement inactif.");
        }

        const result = await route(request, context, transaction);
        const headers = new Headers(result.headers);
        headers.set("Cache-Control", "no-store");
        headers.set("X-Content-Type-Options", "nosniff");
        return new Response(result.body, {
          status: result.status,
          statusText: result.statusText,
          headers,
        });
      }, {
        isolationLevel: "ReadCommitted",
        maxWait: transactionMaxWaitMs,
        timeout: transactionTimeoutMs,
      });
      return response;
    } catch (error) {
      // Keep the response generic, but record a safe diagnostic for operators.
      // Any route/database exception rejects the transaction and rolls it back.
      logTenantDependencyFailure("tenant_transaction", error);
      return errorResponse(503, "Service temporairement indisponible.");
    }
  };
}
