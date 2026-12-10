import { randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const sameOrigin = (request: Request): boolean => {
  try {
    const origin = request.headers.get("Origin");
    return !!origin && origin === new URL(origin).origin && origin === new URL(request.url).origin;
  } catch { return false; }
};
async function readInput(request: Request): Promise<Record<string, unknown> | null> {
  if (!/^application\\/json(?:\\s*;|\\s*$)/i.test(request.headers.get("content-type") ?? "") || !request.body) return null;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 16_384) return null;
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}
function validExpiry(value: unknown): boolean {
  return value === undefined || value === null ||
    (typeof value === "string" && Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now());
}
const list: TenantRoute = async (request, context, tx) => {
  if (request.method !== "GET") return json(405, { error: "Méthode non autorisée." });
  const rows = await tx.$queryRaw<Array<Record<string, unknown>>>\`
    SELECT "id","title","body","audience","status","publishedAt","expiresAt","createdAt"
    FROM public."Announcement" WHERE "organizationId" = \u0024{context.organizationId}::uuid
    ORDER BY "createdAt" DESC LIMIT 100
  \`;
  return json(200, { announcements: rows });
};
const create: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || Object.keys(body).some((key) => !["title", "body", "audience", "expiresAt"].includes(key)) ||
      typeof body.title !== "string" || !body.title.trim() || body.title.length > 160 ||
      typeof body.body !== "string" || !body.body.trim() || body.body.length > 10_000 ||
      !["ALL_FAMILIES", "PARENTS", "STUDENTS"].includes(String(body.audience)) || !validExpiry(body.expiresAt)) {
    return json(400, { error: "Contenu ou audience invalide." });
  }
  const id = randomUUID();
  const rows = await tx.$queryRaw<Array<Record<string, unknown>>>\`
    INSERT INTO public."Announcement"("id","organizationId","authorUserId","title","body","audience","status","expiresAt")
    VALUES (\u0024{id}::uuid,\u0024{context.organizationId}::uuid,\u0024{context.userId}::uuid,
      \u0024{body.title.trim()},\u0024{body.body.trim()},\u0024{body.audience},'DRAFT',
      \u0024{body.expiresAt ? new Date(String(body.expiresAt)) : null})
    RETURNING "id","title","body","audience","status"
  \`;
  await tx.$queryRaw\`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (\u0024{randomUUID()}::uuid,\u0024{context.organizationId}::uuid,\u0024{context.userId}::uuid,
      'announcement.created','Announcement',\u0024{id}::uuid,jsonb_build_object('audience',\u0024{String(body.audience)}))
  \`;
  return json(201, { announcement: rows[0] });
};
const updateDraft: TenantRoute = async (request, context, tx) => {
  if (request.method !== "PATCH" || !sameOrigin(request)) return json(request.method !== "PATCH" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || !uuid(body.announcementId) ||
      Object.keys(body).some((key) => !["announcementId", "title", "body", "audience", "expiresAt"].includes(key)) ||
      (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim() || body.title.length > 160)) ||
      (body.body !== undefined && (typeof body.body !== "string" || !body.body.trim() || body.body.length > 10_000)) ||
      (body.audience !== undefined && !["ALL_FAMILIES", "PARENTS", "STUDENTS"].includes(String(body.audience))) ||
      !validExpiry(body.expiresAt)) return json(400, { error: "Contenu ou identifiant invalide." });
  if (body.title === undefined && body.body === undefined && body.audience === undefined && body.expiresAt === undefined) {
    return json(400, { error: "Aucune modification fournie." });
  }
  const rows = await tx.$queryRaw<Array<{ id: string }>>\`
    UPDATE public."Announcement"
    SET "title" = COALESCE(\u0024{typeof body.title === "string" ? body.title.trim() : null}, "title"),
        "body" = COALESCE(\u0024{typeof body.body === "string" ? body.body.trim() : null}, "body"),
        "audience" = COALESCE(\u0024{typeof body.audience === "string" ? body.audience : null}, "audience"),
        "expiresAt" = CASE WHEN \u0024{"expiresAt" in body} THEN \u0024{body.expiresAt ? new Date(String(body.expiresAt)) : null} ELSE "expiresAt" END,
        "updatedAt" = now()
    WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "id" = \u0024{body.announcementId}::uuid
      AND "authorUserId" = \u0024{context.userId}::uuid AND "status" = 'DRAFT'
    RETURNING "id"
  \`;
  if (!rows.length) return json(404, { error: "Brouillon introuvable ou non modifiable." });
  await tx.$queryRaw\`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (\u0024{randomUUID()}::uuid,\u0024{context.organizationId}::uuid,\u0024{context.userId}::uuid,
      'announcement.updated','Announcement',\u0024{body.announcementId}::uuid,'{}'::jsonb)
  \`;
  return json(200, { updated: true });
};
const publish: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || Object.keys(body).join(",") !== "announcementId" || !uuid(body.announcementId)) return json(400, { error: "Identifiant invalide." });
  const rows = await tx.$queryRaw<Array<{ id: string; title: string; body: string; audience: string; status: string; expiresAt: Date | null }>>\`
    SELECT "id","title","body","audience","status","expiresAt" FROM public."Announcement"
    WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "id" = \u0024{body.announcementId}::uuid FOR UPDATE
  \`;
  if (!rows.length) return json(404, { error: "Annonce introuvable." });
  const announcement = rows[0];
  if (announcement.status !== "DRAFT") return json(409, { error: "Seul un brouillon peut être publié." });
  if (announcement.expiresAt && announcement.expiresAt.getTime() <= Date.now()) return json(400, { error: "Date d’expiration dépassée." });
  const recipients = await tx.$queryRaw<Array<{ userId: string }>>\`
    SELECT DISTINCT targets."userId" FROM (
      SELECT "userId" FROM public."ParentPortalLink"
      WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "status" = 'ACTIVE'
        AND \u0024{announcement.audience} IN ('ALL_FAMILIES','PARENTS')
      UNION
      SELECT "userId" FROM public."StudentPortalLink"
      WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "status" = 'ACTIVE'
        AND \u0024{announcement.audience} IN ('ALL_FAMILIES','STUDENTS')
    ) targets
    JOIN public."Membership" membership ON membership."organizationId" = \u0024{context.organizationId}::uuid
      AND membership."userId" = targets."userId" AND membership."status" = 'ACTIVE'
    ORDER BY targets."userId"
  \`;
  await tx.$queryRaw\`
    UPDATE public."Announcement" SET "status" = 'PUBLISHED',"publishedAt" = now(),"updatedAt" = now()
    WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "id" = \u0024{announcement.id}::uuid
  \`;
  for (const recipient of recipients) {
    await tx.$queryRaw\`
      INSERT INTO public."Notification"("id","organizationId","userId","announcementId","category","title","body","href","dedupeKey")
      VALUES (\u0024{randomUUID()}::uuid,\u0024{context.organizationId}::uuid,\u0024{recipient.userId}::uuid,
        \u0024{announcement.id}::uuid,'ANNOUNCEMENT',\u0024{announcement.title},\u0024{announcement.body.slice(0, 500)},
        '/portal/annonces',\u0024{'announcement:' + announcement.id + ':' + recipient.userId})
      ON CONFLICT ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
    \`;
  }
  await tx.$queryRaw\`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (\u0024{randomUUID()}::uuid,\u0024{context.organizationId}::uuid,\u0024{context.userId}::uuid,
      'announcement.published','Announcement',\u0024{announcement.id}::uuid,
      jsonb_build_object('recipientCount',\u0024{recipients.length},'audience',\u0024{announcement.audience}))
  \`;
  return json(200, { published: true, notificationCount: recipients.length });
};
const archive: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || Object.keys(body).join(",") !== "announcementId" || !uuid(body.announcementId)) return json(400, { error: "Identifiant invalide." });
  const rows = await tx.$queryRaw<Array<{ id: string }>>\`
    UPDATE public."Announcement" SET "status" = 'ARCHIVED',"updatedAt" = now()
    WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "id" = \u0024{body.announcementId}::uuid
      AND "status" = 'PUBLISHED' RETURNING "id"
  \`;
  if (!rows.length) return json(404, { error: "Annonce publiée introuvable." });
  await tx.$queryRaw\`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (\u0024{randomUUID()}::uuid,\u0024{context.organizationId}::uuid,\u0024{context.userId}::uuid,
      'announcement.archived','Announcement',\u0024{body.announcementId}::uuid,'{}'::jsonb)
  \`;
  return json(200, { archived: true });
};
const inbox: TenantRoute = async (request, context, tx) => {
  if (request.method !== "GET") return json(405, { error: "Méthode non autorisée." });
  const [notifications, unread] = await Promise.all([
    tx.$queryRaw<Array<Record<string, unknown>>>\`
      SELECT "id","category","title","body","href","readAt","createdAt" FROM public."Notification"
      WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "userId" = \u0024{context.userId}::uuid
      ORDER BY "createdAt" DESC LIMIT 100
    \`,
    tx.$queryRaw<Array<{ count: number }>>\`
      SELECT count(*)::int AS "count" FROM public."Notification"
      WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "userId" = \u0024{context.userId}::uuid AND "readAt" IS NULL
    \`,
  ]);
  return json(200, { notifications, unreadCount: unread[0]?.count ?? 0 });
};
const markRead: TenantRoute = async (request, context, tx) => {
  if (request.method !== "PATCH" || !sameOrigin(request)) return json(request.method !== "PATCH" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || Object.keys(body).join(",") !== "notificationId" || !uuid(body.notificationId)) return json(400, { error: "Identifiant invalide." });
  const rows = await tx.$queryRaw<Array<{ id: string }>>\`
    UPDATE public."Notification" SET "readAt" = COALESCE("readAt", now())
    WHERE "organizationId" = \u0024{context.organizationId}::uuid AND "userId" = \u0024{context.userId}::uuid
      AND "id" = \u0024{body.notificationId}::uuid RETURNING "id"
  \`;
  return rows.length ? json(200, { read: true }) : json(404, { error: "Notification introuvable." });
};
export function createCommunicationsHandlers(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  return {
    list: createTenantContextMiddleware(auth, database, requirePermissions(["announcement.read"], list)),
    create: createTenantContextMiddleware(auth, database, requirePermissions(["announcement.create"], create)),
    updateDraft: createTenantContextMiddleware(auth, database, requirePermissions(["announcement.create"], updateDraft)),
    publish: createTenantContextMiddleware(auth, database, requirePermissions(["announcement.publish"], publish)),
    archive: createTenantContextMiddleware(auth, database, requirePermissions(["announcement.publish"], archive)),
    inbox: createTenantContextMiddleware(auth, database, requirePermissions(["notification.read"], inbox)),
    markRead: createTenantContextMiddleware(auth, database, requirePermissions(["notification.update"], markRead)),
  };
}
