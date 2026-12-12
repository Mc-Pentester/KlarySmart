import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { hashPassword } from "../auth/crypto.js";

export interface InitialSchoolInput {
  organizationName: string;
  organizationSlug: string;
  administratorName: string;
  administratorEmail: string;
  password: string;
}

export class InitialSchoolProvisioningError extends Error {
  constructor(readonly code: "ALREADY_INITIALIZED" | "INVALID_INPUT" | "UNAVAILABLE") {
    super(code);
    this.name = "InitialSchoolProvisioningError";
  }
}

function validInput(input: InitialSchoolInput): boolean {
  return input.organizationName.trim().length >= 2 &&
    input.organizationName.trim().length <= 160 &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(input.organizationSlug) &&
    input.administratorName.trim().length >= 2 &&
    input.administratorName.trim().length <= 160 &&
    input.administratorEmail.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.administratorEmail) &&
    input.password.length >= 12 &&
    Buffer.byteLength(input.password, "utf8") <= 1024;
}

/**
 * The onboarding connection is dedicated to klarysmart_onboarding_service.
 * SET LOCAL ROLE confines writes to the provisioner grants; the global
 * advisory lock and SECURITY DEFINER claim function make first-run atomic.
 */
export async function provisionInitialSchool(
  database: PrismaClient,
  input: InitialSchoolInput,
): Promise<{ organizationId: string; organizationSlug: string; administratorEmail: string }> {
  if (!validInput(input)) throw new InitialSchoolProvisioningError("INVALID_INPUT");

  const organizationId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const passwordHash = await hashPassword(input.password);
  const now = new Date();

  try {
    await database.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL ROLE klarysmart_provisioner");
      // Lock separately so READ COMMITTED takes a fresh snapshot after waiting.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(73194721003811)`;
      const claim = await tx.$queryRaw<Array<{ claimed: boolean }>>`
        SELECT public.onboarding_claim_initial_setup() AS claimed
      `;
      if (claim[0]?.claimed !== true) {
        throw new InitialSchoolProvisioningError("ALREADY_INITIALIZED");
      }

      await tx.$queryRaw`
        SELECT set_config('app.current_organization_id', ${organizationId}, true)
      `;
      await tx.$executeRaw`
        INSERT INTO public."Organization"
          ("id", "name", "slug", "countryCode", "currency", "timezone", "status", "createdAt", "updatedAt")
        VALUES
          (${organizationId}::uuid, ${input.organizationName.trim()}, ${input.organizationSlug},
           'HT', 'HTG', 'America/Port-au-Prince', 'ACTIVE', ${now}, ${now})
      `;
      await tx.$executeRaw`
        INSERT INTO public."User" ("id", "email", "displayName")
        VALUES (${userId}::uuid, ${input.administratorEmail.trim().toLowerCase()}, ${input.administratorName.trim()})
      `;
      await tx.$executeRaw`
        INSERT INTO public."Membership" ("id", "organizationId", "userId", "status")
        VALUES (${membershipId}::uuid, ${organizationId}::uuid, ${userId}::uuid, 'ACTIVE')
      `;
      await tx.$executeRaw`
        INSERT INTO public."AuthCredential" ("userId", "passwordHash")
        VALUES (${userId}::uuid, ${passwordHash})
      `;
    }, { isolationLevel: "ReadCommitted", maxWait: 10000, timeout: 20000 });
  } catch (error) {
    if (error instanceof InitialSchoolProvisioningError) throw error;
    const message = error instanceof Error ? error.message : "";
    if (message.includes("Unique constraint") || message.includes("duplicate key")) {
      throw new InitialSchoolProvisioningError("INVALID_INPUT");
    }
    throw new InitialSchoolProvisioningError("UNAVAILABLE");
  }

  return {
    organizationId,
    organizationSlug: input.organizationSlug,
    administratorEmail: input.administratorEmail.trim().toLowerCase(),
  };
}
