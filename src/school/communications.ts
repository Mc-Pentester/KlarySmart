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
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type") ?? "") || !request.body) return null;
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
  const rows = await tx.$queryRaw<Array<Record<string, unknown>>>`
    SELECT "id","title","body","audience","status","publishedAt","expiresAt","createdAt"
    FROM public."Announcement" WHERE "organizationId" = ${context.organizationId}::uuid
    ORDER BY "createdAt" DESC LIMIT 100
  `;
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
  const rows = await tx.$queryRaw<Array<Record<string, unknown>>>`
    INSERT INTO public."Announcement"("id","organizationId","authorUserId","title","body","audience","status","expiresAt")
    VALUES (${id}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,
      ${body.title.trim()},${body.body.trim()},${body.audience},'DRAFT',
      ${body.expiresAt ? new Date(String(body.expiresAt)) : null})
    RETURNING "id","title","body","audience","status"
  `;
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,
      'announcement.created','Announcement',${id}::uuid,jsonb_build_object('audience',${String(body.audience)}))
  `;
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
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    UPDATE public."Announcement"
    SET "title" = COALESCE(${typeof body.title === "string" ? body.title.trim() : null}, "title"),
        "body" = COALESCE(${typeof body.body === "string" ? body.body.trim() : null}, "body"),
        "audience" = COALESCE(${typeof body.audience === "string" ? body.audience : null}, "audience"),
        "expiresAt" = CASE WHEN ${"expiresAt" in body} THEN ${body.expiresAt ? new Date(String(body.expiresAt)) : null} ELSE "expiresAt" END,
        "updatedAt" = now()
    WHERE "organizationId" = ${context.organizationId}::uuid AND "id" = ${body.announcementId}::uuid
      AND "authorUserId" = ${context.userId}::uuid AND "status" = 'DRAFT'
    RETURNING "id"
  `;
  if (!rows.length) return json(404, { error: "Brouillon introuvable ou non modifiable." });
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,
      'announcement.updated','Announcement',${body.announcementId}::uuid,'{}'::jsonb)
  `;
  return json(200, { updated: true });
};
const publish: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || Object.keys(body).join(",") !== "announcementId" || !uuid(body.announcementId)) return json(400, { error: "Identifiant invalide." });
  const rows = await tx.$queryRaw<Array<{ id: string; title: string; body: string; audience: string; status: string; expiresAt: Date | null }>>`
    SELECT "id","title","body","audience","status","expiresAt" FROM public."Announcement"
    WHERE "organizationId" = ${context.organizationId}::uuid AND "id" = ${body.announcementId}::uuid FOR UPDATE
  `;
  if (!rows.length) return json(404, { error: "Annonce introuvable." });
  const announcement = rows[0];
  if (announcement.status !== "DRAFT") return json(409, { error: "Seul un brouillon peut être publié." });
  if (announcement.expiresAt && announcement.expiresAt.getTime() <= Date.now()) return json(400, { error: "Date d’expiration dépassée." });
  const recipients = await tx.$queryRaw<Array<{ userId: string; href: string }>>`
    SELECT DISTINCT ON (targets."userId") targets."userId", targets."href" FROM (
      SELECT "userId", '/portail/parents'::text AS "href", 1 AS priority
      FROM public."ParentPortalLink"
      WHERE "organizationId" = ${context.organizationId}::uuid AND "status" = 'ACTIVE'
        AND ${announcement.audience} IN ('ALL_FAMILIES','PARENTS')
      UNION ALL
      SELECT "userId", '/portail/eleves'::text AS "href", 2 AS priority
      FROM public."StudentPortalLink"
      WHERE "organizationId" = ${context.organizationId}::uuid AND "status" = 'ACTIVE'
        AND ${announcement.audience} IN ('ALL_FAMILIES','STUDENTS')
    ) targets
    JOIN public."Membership" membership ON membership."organizationId" = ${context.organizationId}::uuid
      AND membership."userId" = targets."userId" AND membership."status" = 'ACTIVE'
    LEFT JOIN public."NotificationPreference" preference ON preference."organizationId"=membership."organizationId" AND preference."userId"=membership."userId"
    WHERE COALESCE(preference."announcements",true)=true
    ORDER BY targets."userId", targets.priority
  `;
  await tx.$queryRaw`
    UPDATE public."Announcement" SET "status" = 'PUBLISHED',"publishedAt" = now(),"updatedAt" = now()
    WHERE "organizationId" = ${context.organizationId}::uuid AND "id" = ${announcement.id}::uuid
  `;
  for (const recipient of recipients) {
    await tx.$queryRaw`
      INSERT INTO public."Notification"("id","organizationId","userId","announcementId","category","title","body","href","dedupeKey")
      VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${recipient.userId}::uuid,
        ${announcement.id}::uuid,'ANNOUNCEMENT',${announcement.title},${announcement.body.slice(0, 500)},
        ${recipient.href},${'announcement:' + announcement.id + ':' + recipient.userId})
      ON CONFLICT ("organizationId","userId","dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING
    `;
  }
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,
      'announcement.published','Announcement',${announcement.id}::uuid,
      jsonb_build_object('recipientCount',${recipients.length},'audience',${announcement.audience}))
  `;
  return json(200, { published: true, notificationCount: recipients.length });
};
const archive: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || Object.keys(body).join(",") !== "announcementId" || !uuid(body.announcementId)) return json(400, { error: "Identifiant invalide." });
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    UPDATE public."Announcement" SET "status" = 'ARCHIVED',"updatedAt" = now()
    WHERE "organizationId" = ${context.organizationId}::uuid AND "id" = ${body.announcementId}::uuid
      AND "status" = 'PUBLISHED' RETURNING "id"
  `;
  if (!rows.length) return json(404, { error: "Annonce publiée introuvable." });
  await tx.$queryRaw`
    INSERT INTO public."AuditEvent"("id","organizationId","actorUserId","action","entityType","entityId","metadata")
    VALUES (${randomUUID()}::uuid,${context.organizationId}::uuid,${context.userId}::uuid,
      'announcement.archived','Announcement',${body.announcementId}::uuid,'{}'::jsonb)
  `;
  return json(200, { archived: true });
};
const inbox: TenantRoute = async (request, context, tx) => {
  if (request.method !== "GET") return json(405, { error: "Méthode non autorisée." });
  const [notifications, unread] = await Promise.all([
    tx.$queryRaw<Array<Record<string, unknown>>>`
      SELECT "id","category","title","body","href","readAt","createdAt" FROM public."Notification"
      WHERE "organizationId" = ${context.organizationId}::uuid AND "userId" = ${context.userId}::uuid
      ORDER BY "createdAt" DESC LIMIT 100
    `,
    tx.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS "count" FROM public."Notification"
      WHERE "organizationId" = ${context.organizationId}::uuid AND "userId" = ${context.userId}::uuid AND "readAt" IS NULL
    `,
  ]);
  return json(200, { notifications, unreadCount: unread[0]?.count ?? 0 });
};
const markRead: TenantRoute = async (request, context, tx) => {
  if (request.method !== "PATCH" || !sameOrigin(request)) return json(request.method !== "PATCH" ? 405 : 403, { error: "Requête non autorisée." });
  const body = await readInput(request);
  if (!body || Object.keys(body).join(",") !== "notificationId" || !uuid(body.notificationId)) return json(400, { error: "Identifiant invalide." });
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    UPDATE public."Notification" SET "readAt" = COALESCE("readAt", now())
    WHERE "organizationId" = ${context.organizationId}::uuid AND "userId" = ${context.userId}::uuid
      AND "id" = ${body.notificationId}::uuid RETURNING "id"
  `;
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
