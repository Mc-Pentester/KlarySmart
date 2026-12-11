import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type Platform = "WEB" | "ANDROID" | "IOS" | "WINDOWS" | "LINUX";
type DeviceRow = { id: string; platform: Platform; createdAt: Date | string; lastSeenAt: Date | string | null };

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
  const rows = await tx.$queryRaw<DeviceRow[]> `
    INSERT INTO public."Device" ("id", "organizationId", "membershipId", "deviceKey", "platform", "lastSeenAt", "createdAt")
    VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.membershipId}::uuid, ${String(body.deviceKey)}, ${String(body.platform)}::"DevicePlatform", now(), now())
    ON CONFLICT ("organizationId", "deviceKey") DO UPDATE
      SET "lastSeenAt" = now()
      WHERE public."Device"."membershipId" = EXCLUDED."membershipId"
        AND public."Device"."platform" = EXCLUDED."platform"
    RETURNING "id", "platform", "createdAt", "lastSeenAt"
  `;
  if (rows.length !== 1) return json(409, { error: "Cet identifiant d’appareil est déjà associé à une autre adhésion ou plateforme." });
  const device = rows[0];
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent" ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
    VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid, 'sync.device.registered', 'Device', ${device.id}, jsonb_build_object('platform', ${device.platform}))
    ON CONFLICT DO NOTHING
  `;
  return json(200, { device });
};

const listRoute: TenantRoute = async (_request, context, tx) => {
  const devices = await tx.$queryRaw<DeviceRow[]>`
    SELECT "id", "platform", "createdAt", "lastSeenAt"
    FROM public."Device"
    WHERE "organizationId" = ${context.organizationId}::uuid
      AND "membershipId" = ${context.membershipId}::uuid
    ORDER BY "createdAt" DESC, "id" ASC
  `;
  return json(200, { devices });
};

export function createSyncDeviceHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  return {
    register: createTenantContextMiddleware(auth, database, requirePermissions(["sync.push"], registerRoute)),
    list: createTenantContextMiddleware(auth, database, requirePermissions(["sync.read"], listRoute)),
  };
}
