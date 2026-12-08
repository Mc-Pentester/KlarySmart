import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

type CampusRow = { id: string; name: string; code: string; createdAt: Date | string };
type JsonObject = Record<string, unknown>;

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
    return new URL(origin).origin === new URL(request.url).origin;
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
    const rows = await tx.$queryRaw<CampusRow[]>\`
      SELECT "id", "name", "code", "createdAt"
      FROM public."Campus"
      WHERE "organizationId" = ${context.organizationId}::uuid
      ORDER BY "name" ASC, "code" ASC
    \`;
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

    const rows = await tx.$queryRaw<CampusRow[]>\`
      INSERT INTO public."Campus" ("id", "organizationId", "name", "code")
      VALUES (${randomUUID()}::uuid, ${context.organizationId}::uuid, ${name}, ${code})
      ON CONFLICT ("organizationId", "code") DO NOTHING
      RETURNING "id", "name", "code", "createdAt"
    \`;
    if (rows.length === 0) return json(409, { error: "Ce code de campus existe déjà." });
    return json(201, { campus: rows[0] });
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

    const rows = await tx.$queryRaw<CampusRow[]>\`
      UPDATE public."Campus"
      SET "name" = ${name}
      WHERE "id" = ${id}::uuid
        AND "organizationId" = ${context.organizationId}::uuid
      RETURNING "id", "name", "code", "createdAt"
    \`;
    if (rows.length === 0) return json(404, { error: "Campus introuvable." });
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
} {
  const protect = (permission: string, route: TenantRoute) =>
    createTenantContextMiddleware(auth, database, requirePermissions([permission], route));

  return {
    list: protect("campus.read", listCampusRoute()),
    create: protect("campus.create", createCampusRoute()),
    rename: protect("campus.update", renameCampusRoute()),
  };
}
