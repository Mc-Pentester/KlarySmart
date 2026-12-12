import {
  InitialSchoolProvisioningError,
  provisionInitialSchool,
  type InitialSchoolInput,
} from "./onboarding.js";
import type { PrismaClient } from "@prisma/client";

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

function trustedSameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null") return false;
  try {
    const parsed = new URL(origin);
    const requestUrl = new URL(request.url);
    return parsed.origin === origin &&
      parsed.origin === requestUrl.origin &&
      (parsed.protocol === "https:" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

async function readBody(request: Request): Promise<InitialSchoolInput | null> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > 16 * 1024) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > 16 * 1024) {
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
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const input = value as Record<string, unknown>;
    const keys = Object.keys(input).sort().join(",");
    if (keys !== "administratorEmail,administratorName,organizationName,organizationSlug,password,setupToken") return null;
    if (Object.values(input).some((field) => typeof field !== "string")) return null;
    return input as unknown as InitialSchoolInput;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function createInitialSchoolOnboardingHandler(
  database: PrismaClient,
  expectedSetupToken: string,
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "POST") return json(405, { error: "Méthode non autorisée." });
    if (!trustedSameOrigin(request)) return json(403, { error: "Origine non autorisée." });
    const input = await readBody(request);
    if (!input) return json(400, { error: "Données d’initialisation invalides." });

    try {
      const result = await provisionInitialSchool(database, input, expectedSetupToken);
      return json(201, {
        organization: { id: result.organizationId, slug: result.organizationSlug },
        administrator: { email: result.administratorEmail },
      });
    } catch (error) {
      if (error instanceof InitialSchoolProvisioningError) {
        if (error.code === "ALREADY_INITIALIZED") return json(409, { error: "KlarySmart a déjà été initialisé." });
        if (error.code === "INVALID_SETUP_TOKEN") return json(403, { error: "Code d’initialisation invalide." });
        if (error.code === "INVALID_INPUT") return json(400, { error: "Les informations fournies sont invalides ou déjà utilisées." });
      }
      return json(503, { error: "Le service d’initialisation est temporairement indisponible." });
    }
  };
}
