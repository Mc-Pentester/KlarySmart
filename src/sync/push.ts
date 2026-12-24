import { createHash, randomUUID } from "node:crypto";
import type { AuthHttpService } from "../auth/http.js";
import { createTenantContextMiddleware, type TenantDatabase, type TenantRoute } from "../auth/tenant-context.js";
import { requirePermissions } from "../auth/permissions.js";

const MAX_BATCH = 25;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_NEW_OPERATIONS_PER_DEVICE_WINDOW = 250;
const MAX_POSTGRES_INTEGER = 2_147_483_647;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AGGREGATE_TYPE = /^[a-z][a-z0-9_.-]{1,63}$/;

type PushOperation = {
  idempotencyKey: string;
  aggregateType: string;
  aggregateId: string;
  operationKind: "CREATE" | "UPDATE" | "DELETE";
  sequence: number;
  baseVersion: number;
  payload: Record<string, unknown>;
  payloadHash: string;
};

type InboxRow = {
  id: string;
  payloadHash: string;
  aggregateType: string;
  aggregateId: string;
  sequence: number;
  baseVersion: number;
  status: string;
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  try {
    return !!origin && new URL(origin).origin === origin && origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function canonicalJson(value: unknown, depth = 0): string {
  if (depth > 20) throw new Error("Payload nesting limit exceeded.");
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite numbers are not supported.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map((item) => canonicalJson(item, depth + 1)).join(",") + "]";
  if (typeof value === "object") {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).sort();
    if (keys.some((key) => key === "__proto__" || key === "prototype" || key === "constructor")) {
      throw new Error("Unsafe payload property.");
    }
    return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalJson(object[key], depth + 1)).join(",") + "}";
  }
  throw new Error("Payload contains an unsupported value.");
}

async function readJson(request: Request): Promise<unknown | null> {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type") ?? "") || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function parseBatch(value: unknown): { deviceId: string; operations: PushOperation[] } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).sort().join(",") !== "deviceId,operations" ||
      typeof body.deviceId !== "string" || !UUID.test(body.deviceId) ||
      !Array.isArray(body.operations) || body.operations.length < 1 || body.operations.length > MAX_BATCH) return null;

  const operations: PushOperation[] = [];
  const idempotencyKeys = new Set<string>();
  const aggregateSequences = new Set<string>();
  for (const item of body.operations) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const op = item as Record<string, unknown>;
    if (Object.keys(op).sort().join(",") !== "aggregateId,aggregateType,baseVersion,idempotencyKey,operationKind,payload,sequence" ||
        !["CREATE", "UPDATE", "DELETE"].includes(String(op.operationKind)) ||
        typeof op.idempotencyKey !== "string" || !UUID.test(op.idempotencyKey) ||
        typeof op.aggregateType !== "string" || !AGGREGATE_TYPE.test(op.aggregateType) ||
        typeof op.aggregateId !== "string" || !UUID.test(op.aggregateId) ||
        !Number.isSafeInteger(op.sequence) || (op.sequence as number) < 1 || (op.sequence as number) > MAX_POSTGRES_INTEGER ||
        !Number.isSafeInteger(op.baseVersion) || (op.baseVersion as number) < 0 || (op.baseVersion as number) > MAX_POSTGRES_INTEGER ||
        !op.payload || typeof op.payload !== "object" || Array.isArray(op.payload) ||
        (op.operationKind === "CREATE" && (op.baseVersion !== 0 || op.sequence !== 1)) ||
        (op.operationKind !== "CREATE" && ((op.baseVersion as number) < 1 || op.sequence !== (op.baseVersion as number) + 1)) ||
        (op.operationKind === "DELETE" && Object.keys(op.payload as Record<string, unknown>).length !== 0)) return null;

    let canonical: string;
    try {
      canonical = canonicalJson(op.payload);
    } catch {
      return null;
    }
    if (new TextEncoder().encode(canonical).byteLength > MAX_PAYLOAD_BYTES) return null;

    const sequenceKey = op.aggregateType + ":" + op.aggregateId + ":" + op.sequence;
    if (idempotencyKeys.has(op.idempotencyKey) || aggregateSequences.has(sequenceKey)) return null;
    idempotencyKeys.add(op.idempotencyKey);
    aggregateSequences.add(sequenceKey);
    operations.push({
      idempotencyKey: op.idempotencyKey,
      aggregateType: op.aggregateType,
      aggregateId: op.aggregateId,
      operationKind: op.operationKind as PushOperation["operationKind"],
      sequence: op.sequence as number,
      baseVersion: op.baseVersion as number,
      payload: op.payload as Record<string, unknown>,
      payloadHash: createHash("sha256").update(canonical).digest("hex"),
    });
  }
  return { deviceId: body.deviceId, operations };
}

const pushRoute: TenantRoute = async (request, context, tx) => {
  if (request.method !== "POST" || !sameOrigin(request)) {
    return json(request.method !== "POST" ? 405 : 403, { error: "Requête non autorisée." });
  }
  const parsed = parseBatch(await readJson(request));
  if (!parsed) return json(400, { error: "Lot de synchronisation invalide ou trop volumineux." });

  const devices = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM public."Device"
    WHERE "organizationId" = ${context.organizationId}::uuid
      AND "membershipId" = ${context.membershipId}::uuid
      AND "id" = ${parsed.deviceId}::uuid
      AND "revokedAt" IS NULL
    FOR UPDATE
  `;
  if (devices.length !== 1) return json(403, { error: "Appareil non autorisé ou révoqué.", code: "DEVICE_REVOKED" });

  // Acquire all idempotency and aggregate-sequence locks in stable order. This
  // makes preflight + insert atomic across concurrent requests and tabs.
  const lockKeys = new Set<string>();
  for (const op of parsed.operations) {
    lockKeys.add(context.organizationId + ":sync:device:" + parsed.deviceId);
    lockKeys.add(context.organizationId + ":sync:device-idem:" + parsed.deviceId + ":" + op.idempotencyKey);
    lockKeys.add(context.organizationId + ":sync:sequence:" + op.aggregateType + ":" + op.aggregateId + ":" + op.sequence);
  }
  for (const key of [...lockKeys].sort()) {
    await tx.$queryRaw`SELECT 1 AS "locked" FROM (SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))) AS advisory_lock`;
  }

  const decisions: Array<{ operation: PushOperation; existing?: InboxRow }> = [];
  for (const op of parsed.operations) {
    const existing = await tx.$queryRaw<InboxRow[]>`
      SELECT "id", "payloadHash", "aggregateType", "aggregateId", "sequence", "baseVersion", "status"
      FROM public."SyncInboxOperation"
      WHERE "organizationId" = ${context.organizationId}::uuid
        AND "deviceId" = ${parsed.deviceId}::uuid
        AND "idempotencyKey" = ${op.idempotencyKey}
      FOR UPDATE
    `;
    if (existing.length) {
      const row = existing[0];
      if (row.payloadHash !== op.payloadHash || row.aggregateType !== op.aggregateType ||
          row.aggregateId !== op.aggregateId || row.sequence !== op.sequence || row.baseVersion !== op.baseVersion) {
        return json(409, { error: "Clé d’idempotence déjà utilisée avec un contenu différent.", code: "IDEMPOTENCY_KEY_REUSED" });
      }
      decisions.push({ operation: op, existing: row });
      continue;
    }

    const sequenceConflict = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM public."SyncInboxOperation"
      WHERE "organizationId" = ${context.organizationId}::uuid
        AND "aggregateType" = ${op.aggregateType}
        AND "aggregateId" = ${op.aggregateId}::uuid
        AND "sequence" = ${op.sequence}
      LIMIT 1
      FOR UPDATE
    `;
    if (sequenceConflict.length) {
      return json(409, { error: "Séquence d’agrégat déjà reçue sous une autre opération.", code: "AGGREGATE_SEQUENCE_REUSED" });
    }
    decisions.push({ operation: op });
  }

  const newOperationCount = decisions.filter((decision) => !decision.existing).length;
  const recent = await tx.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count
    FROM public."SyncInboxOperation"
    WHERE "organizationId" = ${context.organizationId}::uuid
      AND "deviceId" = ${parsed.deviceId}::uuid
      AND "receivedAt" >= now() - interval '5 minutes'
  `;
  if ((recent[0]?.count ?? 0) + newOperationCount > MAX_NEW_OPERATIONS_PER_DEVICE_WINDOW) {
    return json(429, { error: "Limite temporaire de synchronisation atteinte.", code: "SYNC_PUSH_RATE_LIMITED" });
  }

  const results: Array<{ idempotencyKey: string; operationId: string; status: string; duplicate: boolean }> = [];
  for (const decision of decisions) {
    const op = decision.operation;
    if (decision.existing) {
      results.push({ idempotencyKey: op.idempotencyKey, operationId: decision.existing.id, status: decision.existing.status, duplicate: true });
      continue;
    }
    const id = randomUUID();
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public."SyncInboxOperation"
        ("id", "organizationId", "deviceId", "idempotencyKey", "aggregateType", "aggregateId",
         "sequence", "baseVersion", "operationKind", "payloadHash", "payload", "status", "receivedAt")
      VALUES (
        ${id}::uuid, ${context.organizationId}::uuid, ${parsed.deviceId}::uuid,
        ${op.idempotencyKey}, ${op.aggregateType}, ${op.aggregateId}::uuid,
        ${op.sequence}, ${op.baseVersion}, ${op.operationKind}, ${op.payloadHash},
        ${JSON.stringify(op.payload)}::jsonb, 'PENDING'::"SyncOperationStatus", now()
      )
      RETURNING "id"
    `;
    if (rows.length !== 1) throw new Error("Sync inbox insert failed.");
    await tx.$queryRaw`
      INSERT INTO public."AuditEvent" ("id", "organizationId", "actorUserId", "action", "entityType", "entityId", "metadata")
      VALUES (
        ${randomUUID()}::uuid, ${context.organizationId}::uuid, ${context.userId}::uuid,
        'sync.push.queued', 'SyncInboxOperation', ${id},
        jsonb_build_object('deviceId', ${parsed.deviceId}, 'aggregateType', ${op.aggregateType},
          'sequence', ${op.sequence}, 'payloadHash', ${op.payloadHash})
      )
    `;
    results.push({ idempotencyKey: op.idempotencyKey, operationId: id, status: "PENDING", duplicate: false });
  }

  await tx.$queryRaw`
    UPDATE public."Device" SET "lastSeenAt" = now()
    WHERE "organizationId" = ${context.organizationId}::uuid
      AND "membershipId" = ${context.membershipId}::uuid
      AND "id" = ${parsed.deviceId}::uuid AND "revokedAt" IS NULL
  `;
  return json(202, { accepted: results.length, operations: results, processing: results.some((item) => item.status === "PENDING") ? "pending" : "settled" });
};

export function createSyncPushHandler(auth: Pick<AuthHttpService, "authenticate">, database: TenantDatabase) {
  return createTenantContextMiddleware(auth, database, requirePermissions(["sync.push"], pushRoute));
}
