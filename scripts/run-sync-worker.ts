import { PrismaClient } from "@prisma/client";
import { processSyncInboxBatch } from "../src/sync/worker.js";
import type { TenantDatabase } from "../src/auth/tenant-context.js";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function safeErrorMetadata(error: unknown): {
  errorName: string;
  errorCode?: string;
  safeMessage?: string;
} {
  const candidate = error && typeof error === "object"
    ? error as { name?: unknown; code?: unknown; message?: unknown }
    : {};
  const errorName = typeof candidate.name === "string" && /^[A-Za-z][A-Za-z0-9]*$/.test(candidate.name)
    ? candidate.name
    : "UnknownError";
  const errorCode = typeof candidate.code === "string" && /^[A-Z0-9_]{1,40}$/.test(candidate.code)
    ? candidate.code
    : undefined;

  // Only emit known configuration messages. Database/driver messages may
  // contain connection details, SQL text, or values from school records.
  const message = typeof candidate.message === "string" ? candidate.message : "";
  const safeMessage = /^Missing required environment variable: [A-Z0-9_]+$/.test(message) ||
    message === "Use separate least-privilege runtime and tenant-enumeration database credentials." ||
    message === "SYNC_WORKER_BATCH_SIZE must be an integer from 1 to 25."
    ? message
    : undefined;

  return { errorName, ...(errorCode ? { errorCode } : {}), ...(safeMessage ? { safeMessage } : {}) };
}

async function runBatch(): Promise<void> {
  const runtimeUrl = requiredEnv("DATABASE_URL");
  const enumerationUrl = requiredEnv("SYNC_WORKER_ENUM_DATABASE_URL");
  if (runtimeUrl === enumerationUrl) throw new Error("Use separate least-privilege runtime and tenant-enumeration database credentials.");
  const batchSize = Number(process.env.SYNC_WORKER_BATCH_SIZE ?? "25");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 25) throw new Error("SYNC_WORKER_BATCH_SIZE must be an integer from 1 to 25.");
  const enumerator = new PrismaClient({ datasources: { db: { url: enumerationUrl } } });
  const runtime = new PrismaClient({ datasources: { db: { url: runtimeUrl } } });
  let processed = 0;
  let applied = 0;
  let rejected = 0;
  let tenantErrors = 0;
  try {
    const organizations = await enumerator.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM public.list_active_sync_organizations()
    `;
    const database = runtime as unknown as TenantDatabase;
    for (const organization of organizations) {
      try {
        const result = await processSyncInboxBatch(database, organization.id, batchSize);
        processed += result.processed;
        applied += result.applied;
        rejected += result.failed;
      } catch (error) {
        tenantErrors += 1;
        console.error(JSON.stringify({
          event: "sync_worker_tenant_error",
          organizationId: organization.id,
          ...safeErrorMetadata(error),
        }));
      }
    }
    console.info(JSON.stringify({ event: "sync_worker_batch_completed", tenants: organizations.length, processed, applied, rejected, tenantErrors }));
    if (tenantErrors > 0) process.exitCode = 1;
  } finally {
    await Promise.all([enumerator.$disconnect(), runtime.$disconnect()]);
  }
}

async function main(): Promise<void> {
  if (!process.argv.includes("--watch")) return runBatch();
  const intervalMs = Number(process.env.SYNC_WORKER_POLL_INTERVAL_MS ?? "5000");
  if (!Number.isInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 300_000) {
    throw new Error("SYNC_WORKER_POLL_INTERVAL_MS must be an integer from 1000 to 300000.");
  }
  let stopping = false;
  process.once("SIGINT", () => { stopping = true; });
  process.once("SIGTERM", () => { stopping = true; });
  console.info(JSON.stringify({ event: "sync_worker_watch_started", intervalMs }));
  while (!stopping) {
    try {
      await runBatch();
    } catch (error) {
      console.error(JSON.stringify({ event: "sync_worker_watch_iteration_error", ...safeErrorMetadata(error) }));
    }
    if (!stopping) await new Promise<void>(resolve => setTimeout(resolve, intervalMs));
  }
  console.info(JSON.stringify({ event: "sync_worker_watch_stopped" }));
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({ event: "sync_worker_fatal", ...safeErrorMetadata(error) }));
  process.exitCode = 1;
});
