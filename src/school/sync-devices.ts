import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type Platform = "WEB" | "ANDROID" | "IOS" | "WINDOWS" | "LINUX";
type DeviceRow = { id: string; platform: Platform; createdAt: Date | string; lastSeenAt: Date | string | null; revokedAt: Date | string | null };
const MAX_ACTIVE_DEVICES_PER_MEMBERSHIP = 10;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  try { return !!origin && new URL(origin).origin === origin && origin === new URL(request.url).origin; } catch { return false; }
}
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type") ?? "") || !request.body) return null;
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      total += part.value.byteLength;
      if (total > 2048) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; } finally { reader.releaseLock(); }
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

const registerRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readBody(request);
  if (!body || Object.keys(body).sort().join(",") !== "deviceKey,platform" || !isUuid(body.deviceKey) ||
      !["WEB", "ANDROID", "IOS", "WINDOWS", "LINUX"].includes(String(body.platform))) {
    return json(400, { error: "Identifiant ou plateforme de l’appareil invalide." });
  }
  // Serialize the per-membership active-device cap and the organization-wide device-key uniqueness check.
  await tx.$queryRaw`SELECT 1 AS "locked" FROM (
    SELECT pg_advisory_xact_lock(hashtextextended(${context.organizationId} || ':membership:' || ${context.membershipId}, 0))
  ) AS advisory_lock`;
  await tx.$queryRaw`SELECT 1 AS "locked" FROM (
    SELECT pg_advisory_xact_lock(hashtextextended(${context.organizationId} || ':device:' || ${String(body.deviceKey)}, 0))
  ) AS advisory_lock`;
  const existing = await tx.$queryRaw<Array<DeviceRow & { membershipId: string }>>`
    SELECT "id", "membershipId", "platform", "createdAt", "lastSeenAt", "revokedAt"
    FROM public."Device"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "deviceKey" = ${String(body.deviceKey)} FOR UPDATE
  `;
  if (existing.length) {
    const current = existing[0];
    if (current.membershipId !== context.membershipId || current.platform !== body.platform || current.revokedAt !== null) {
      return json(409, { error: "Cet identifiant est déjà utilisé, associé à une autre adhésion ou révoqué." });
    }
    const updated = await tx.$queryRaw<DeviceRow[]>`
      UPDATE public."Device" SET "lastSeenAt" = now()
      WHERE "organizationId" = ${context.organizationId}::uuid AND "id" = ${current.id}::uuid AND "revokedAt" IS NULL
      RETURNING "id", "platform", "createdAt", "lastSeenAt", "revokedAt"
    `;
    return updated.length === 1 ? json(200, { device: updated[0] }) : json(409, { error: "Cet appareil n’est plus actif." });
  }
  const counts = await tx.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count FROM public."Device"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "membershipId" = ${context.membershipId}::uuid AND "revokedAt" IS NULL
  `;
  if ((counts[0]?.count ?? 0) >= MAX_ACTIVE_DEVICES_PER_MEMBERSHIP) return json(429, { error: "La limite de 10 appareils actifs par adhésion est atteinte." });
  const rows = await tx.$queryRaw<DeviceRow[]>`
    INSERT INTO public."Device" ("id", "organizationId", "membershipId", "deviceKey", "platform", "lastSeenAt", "createdAt", "revokedAt")
    VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.membershipId}::uuid, ${String(body.deviceKey)}, ${String(body.platform)}::"DevicePlatform", now(), now(), NULL)
    RETURNING "id", "platform", "createdAt", "lastSeenAt", "revokedAt"
  `;
  const device = rows[0];
  if (!device) return json(500, { error: "Enregistrement de l’appareil impossible." });
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent" ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
    VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid, 'sync.device.registered', 'Device', ${device.id}, jsonb_build_object('platform', ${device.platform}))
  `;
  return json(201, { device });
};

const listRoute: TenantRoute = async (_request, context, tx) => {
  const devices = await tx.$queryRaw<DeviceRow[]>`
    SELECT "id", "platform", "createdAt", "lastSeenAt", "revokedAt"
    FROM public."Device" WHERE "organizationId" = ${context.organizationId}::uuid AND "membershipId" = ${context.membershipId}::uuid
    ORDER BY "createdAt" DESC, "id" ASC
  `;
  return json(200, { devices });
};

const revokeRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "DELETE" || !sameOrigin(request)) return json(request.method !== "DELETE" ? 405 : 403, { error: "Requête non autorisée." });
  const match = new URL(request.url).pathname.match(/\/api\/school\/sync\/devices\/([0-9a-f-]{36})\/?$/i);
  const id = match && isUuid(match[1]) ? match[1] : null;
  if (!id) return json(400, { error: "Identifiant d’appareil invalide." });
  const existing = await tx.$queryRaw<Array<DeviceRow & { membershipId: string }>>`
    SELECT "id", "membershipId", "platform", "createdAt", "lastSeenAt", "revokedAt"
    FROM public."Device" WHERE "organizationId" = ${context.organizationId}::uuid
      AND "membershipId" = ${context.membershipId}::uuid AND "id" = ${id}::uuid FOR UPDATE
  `;
  if (!existing.length) return json(404, { error: "Appareil introuvable." });
  if (existing[0].revokedAt !== null) return json(200, { revoked: true, alreadyRevoked: true });
  const rows = await tx.$queryRaw<DeviceRow[]>`
    UPDATE public."Device" SET "revokedAt" = now()
    WHERE "organizationId" = ${context.organizationId}::uuid AND "membershipId" = ${context.membershipId}::uuid
      AND "id" = ${id}::uuid AND "revokedAt" IS NULL
    RETURNING "id", "platform", "createdAt", "lastSeenAt", "revokedAt"
  `;
  if (rows.length !== 1) return json(409, { error: "L’appareil a changé d’état. Rechargez la liste." });
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent" ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
    VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid, 'sync.device.revoked', 'Device', ${id}, jsonb_build_object('platform', ${rows[0].platform}))
  `;
  return json(200, { revoked: true, alreadyRevoked: false });
};

export function createSyncDeviceHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  return {
    register: createTenantContextMiddleware(auth, database, requirePermissions(["sync.push"], registerRoute)),
    list: createTenantContextMiddleware(auth, database, requirePermissions(["sync.read"], listRoute)),
    revoke: createTenantContextMiddleware(auth, database, requirePermissions(["sync.push"], revokeRoute)),
  };
}
