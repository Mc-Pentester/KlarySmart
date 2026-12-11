import { PrismaClient } from "@prisma/client";
import { processSyncInboxBatch } from "../src/sync/worker.js";
import type { TenantDatabase } from "../src/auth/tenant-context.js";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function main(): Promise<void> {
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
      SELECT "id" FROM public."Organization"
      WHERE "status" = 'ACTIVE'::"OrganizationStatus"
      ORDER BY "id" ASC
    `;
    const database = runtime as unknown as TenantDatabase;
    for (const organization of organizations) {
      try {
        const result = await processSyncInboxBatch(database, organization.id, batchSize);
        processed += result.processed;
        applied += result.applied;
        rejected += result.failed;
      } catch {
        tenantErrors += 1;
      }
    }
    console.info(JSON.stringify({ tenants: organizations.length, processed, applied, rejected, tenantErrors }));
    if (tenantErrors > 0) process.exitCode = 1;
  } finally {
    await Promise.all([enumerator.$disconnect(), runtime.$disconnect()]);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown sync worker failure";
  console.error(message);
  process.exitCode = 1;
});
