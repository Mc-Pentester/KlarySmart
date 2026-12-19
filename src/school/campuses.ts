import { createHash, randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute, type TenantTransaction } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type CampusRow = { id: string; name: string; code: string; syncVersion: number; createdAt: Date | string; updatedAt: Date | string };
type JsonObject = Record<string, unknown>;

async function recordCampusChange(
  tx: TenantTransaction,
  organizationId: string,
  campus: CampusRow,
  tombstone?: { deletedAt: Date | string },
): Promise<void> {
  const operationId = randomUUID();
  const idempotencyKey = randomUUID();
  const payloadHash = createHash("sha256")
    .update(JSON.stringify({ id: campus.id, name: campus.name, code: campus.code, syncVersion: campus.syncVersion }))
    .digest("hex");
  await tx.$executeRaw!`
    INSERT INTO public."SyncOperation"
      ("id", "organizationId", "deviceId", "idempotencyKey", "payloadHash", "operationType", "status", "receivedAt", "completedAt")
    VALUES (
      ${operationId}::uuid, ${organizationId}::uuid, NULL, ${idempotencyKey}, ${payloadHash},
      'PUSH'::"SyncOperationType", 'COMPLETED'::"SyncOperationStatus", now(), now()
    )
  `;
  if (tombstone) {
    await tx.$executeRaw!`
      INSERT INTO public."SyncChange"
        ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata", "createdAt")
      VALUES (
        ${randomUUID()}::uuid, ${organizationId}::uuid, ${operationId}::uuid,
        'campus', ${campus.id}::uuid, ${campus.syncVersion}::integer,
        jsonb_build_object('tombstone', jsonb_build_object(
          'id', ${campus.id}::uuid, 'version', ${campus.syncVersion}::integer,
          'deletedAt', ${tombstone.deletedAt instanceof Date ? tombstone.deletedAt.toISOString() : tombstone.deletedAt}::text
        )), now()
      )
    `;
  } else {
    await tx.$executeRaw!`
      INSERT INTO public."SyncChange"
        ("id", "organizationId", "operationId", "entityType", "entityId", "changeVersion", "metadata", "createdAt")
      VALUES (
        ${randomUUID()}::uuid, ${organizationId}::uuid, ${operationId}::uuid,
        'campus', ${campus.id}::uuid, ${campus.syncVersion}::integer,
        jsonb_build_object('campus', jsonb_build_object(
          'id', ${campus.id}::uuid, 'name', ${campus.name}::text, 'code', ${campus.code}::text,
          'syncVersion', ${campus.syncVersion}::integer,
          'createdAt', ${campus.createdAt instanceof Date ? campus.createdAt.toISOString() : campus.createdAt}::text,
          'updatedAt', ${campus.updatedAt instanceof Date ? campus.updatedAt.toISOString() : campus.updatedAt}::text
        )), now()
      )
    `;
  }
}

function json(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

async function readJson(request: Request): Promise<JsonObject | null> {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 8_192) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as JsonObject
      : null;
  } catch {
    return null;
  }
}

function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function campusIdFromUrl(request: Request): string | null {
  const match = new URL(request.url).pathname.match(/\/campuses\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/?$/i);
  return match?.[1] ?? null;
}

function listCampusRoute(): TenantRoute {
  return async (request, context, tx) => {
    if (request.method !== "GET") return json(405, { error: "Méthode non autorisée." }, { Allow: "GET" });
    const rows = await tx.$queryRaw<CampusRow[]>`
      SELECT "id", "name", "code", "syncVersion", "createdAt", "updatedAt"
      FROM public."Campus"
      WHERE "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL
      ORDER BY "name" ASC, "code" ASC
    `;
    return json(200, { campuses: rows });
  };
}

function createCampusRoute(): TenantRoute {
  return async (request, context, tx) => {
    if (request.method !== "POST") return json(405, { error: "Méthode non autorisée." }, { Allow: "POST" });
    if (!hasSameOrigin(request)) return json(403, { error: "Origine non autorisée." });
    const body = await readJson(request);
    if (!body || Object.keys(body).sort().join(",") !== "code,name") {
      return json(400, { error: "Corps JSON invalide." });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    if (name.length < 1 || name.length > 120 || !/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(code)) {
      return json(400, { error: "Nom ou code de campus invalide." });
    }

    const rows = await tx.$queryRaw<CampusRow[]>`
      INSERT INTO public."Campus" ("id", "organizationId", "name", "code")
      VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${name}, ${code})
      ON CONFLICT ("organizationId", "code") DO NOTHING
      RETURNING "id", "name", "code", "syncVersion", "createdAt", "updatedAt"
    `;
    if (rows.length === 0) return json(409, { error: "Ce code de campus existe déjà." });
    await recordCampusChange(tx, context.organizationId, rows[0]);
    return json(201, { campus: rows[0] });
  };
}

function deleteCampusRoute(): TenantRoute {
  return async (request, context, tx) => {
    if (request.method !== "DELETE") return json(405, { error: "Méthode non autorisée." }, { Allow: "DELETE" });
    if (!hasSameOrigin(request)) return json(403, { error: "Origine non autorisée." });
    const id = campusIdFromUrl(request);
    if (!id) return json(400, { error: "Identifiant de campus invalide." });

    const rows = await tx.$queryRaw<Array<CampusRow & { deletedAt: Date | string }>>`
      UPDATE public."Campus"
      SET "deletedAt" = now(), "syncVersion" = "syncVersion" + 1, "updatedAt" = now()
      WHERE "id" = ${id}::uuid
        AND "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL
      RETURNING "id", "name", "code", "syncVersion", "createdAt", "updatedAt", "deletedAt"
    `;
    if (rows.length === 0) return json(404, { error: "Campus introuvable." });
    const campus = rows[0];
    await recordCampusChange(tx, context.organizationId, campus, { deletedAt: campus.deletedAt });
    await tx.$executeRaw!`
      INSERT INTO public."AuditEvent"
        ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
      VALUES (
        ${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid,
        'campus.deleted', 'Campus', ${campus.id},
        jsonb_build_object('code', ${campus.code}, 'syncVersion', ${campus.syncVersion})
      )
    `;
    return json(200, { deleted: true, campusId: campus.id, syncVersion: campus.syncVersion });
  };
}

function renameCampusRoute(): TenantRoute {
  return async (request, context, tx) => {
    if (request.method !== "PATCH") return json(405, { error: "Méthode non autorisée." }, { Allow: "PATCH" });
    if (!hasSameOrigin(request)) return json(403, { error: "Origine non autorisée." });
    const id = campusIdFromUrl(request);
    if (!id) return json(400, { error: "Identifiant de campus invalide." });
    const body = await readJson(request);
    if (!body || Object.keys(body).join(",") !== "name") return json(400, { error: "Corps JSON invalide." });
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 1 || name.length > 120) return json(400, { error: "Nom de campus invalide." });

    const rows = await tx.$queryRaw<CampusRow[]>`
      UPDATE public."Campus"
      SET "name" = ${name}, "syncVersion" = "syncVersion" + 1, "updatedAt" = now()
      WHERE "id" = ${id}::uuid
        AND "organizationId" = ${context.organizationId}::uuid AND "deletedAt" IS NULL
      RETURNING "id", "name", "code", "syncVersion", "createdAt", "updatedAt"
    `;
    if (rows.length === 0) return json(404, { error: "Campus introuvable." });
    await recordCampusChange(tx, context.organizationId, rows[0]);
    return json(200, { campus: rows[0] });
  };
}

/**
 * Portable school-campus route handlers. Mount list/create at
 * /api/school/campuses and rename at /api/school/campuses/:campusId.
 * Every handler authenticates a session, establishes tenant RLS context and
 * checks its server-owned permission declaration in the same transaction.
 */
export function createCampusRouteHandlers(
  auth: Pick<AuthHttpService, "authenticate">,
  database: TenantDatabase,
): {
  list: (request: Request) => Promise<Response>;
  create: (request: Request) => Promise<Response>;
  rename: (request: Request) => Promise<Response>;
  delete: (request: Request) => Promise<Response>;
} {
  const protect = (permission: string, route: TenantRoute) =>
    createTenantContextMiddleware(auth, database, requirePermissions([permission], route));

  return {
    list: protect("campus.read", listCampusRoute()),
    create: protect("campus.create", createCampusRoute()),
    rename: protect("campus.update", renameCampusRoute()),
    delete: protect("campus.delete", deleteCampusRoute()),
  };
}
