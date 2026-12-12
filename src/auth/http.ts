import type { AuthPrincipal, LoginResult } from "./service.js";
import { AuthenticationError, AuthenticationUnavailableError } from "./service.js";

export interface AuthHttpService {
  login(input: { email: string; organizationSlug: string; password: string }): Promise<LoginResult>;
  authenticate(token: string): Promise<AuthPrincipal | null>;
  logout(token: string): Promise<void>;
}

export interface AuthHttpOptions {
  /** Exact browser origins allowed to perform login/logout POST requests. */
  allowedOrigins: readonly string[];
}

const SESSION_COOKIE = "__Host-klarysmart_session";
const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
const MAX_BODY_BYTES = 16 * 1024;

function logUnexpectedAuthHandlerFailure(stage: string, error: unknown): void {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  const prismaCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^P\d{4}$/.test(error.code)
      ? error.code
      : undefined;

  console.error("[KlarySmart auth]", {
    event: "handler_failure",
    stage,
    errorName,
    ...(prismaCode ? { prismaCode } : {}),
  });
}

function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  responseHeaders.set("Referrer-Policy", "no-referrer");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function cookie(token: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function readSessionCookie(header: string | null): string | null {
  if (!header) return null;
  let found: string | null = null;
  for (const item of header.split(";")) {
    const separator = item.indexOf("=");
    if (separator < 0 || item.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    if (found !== null) return null;
    const value = item.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9_-]{40,50}$/.test(value)) return null;
    found = value;
  }
  return found;
}

function isAllowedOrigin(request: Request, allowedOrigins: ReadonlySet<string>): boolean {
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null") return false;
  try {
    const parsed = new URL(origin);
    return parsed.origin === origin && allowedOrigins.has(parsed.origin);
  } catch {
    return false;
  }
}

async function readJsonBody(request: Request): Promise<
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413 | 415 }
> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return { ok: false, status: 415 };
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413 };
  }
  if (!request.body) return { ok: false, status: 400 };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }

  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown };
  } catch {
    return { ok: false, status: 400 };
  }
}

function isLoginInput(value: unknown): value is {
  email: string; organizationSlug: string; password: string;
} {
  if (typeof value !== "object" || value === null) return false;
  const input = value as Record<string, unknown>;
  return typeof input.email === "string" &&
    typeof input.organizationSlug === "string" &&
    typeof input.password === "string" &&
    input.email.length <= 254 &&
    input.organizationSlug.length <= 63 &&
    input.password.length <= 1024;
}

/**
 * Framework-neutral Web Request handler for the three authentication endpoints.
 * Mount this handler behind HTTPS and pass the exact frontend origins at startup.
 */
export function createAuthHttpHandler(
  auth: AuthHttpService,
  options: AuthHttpOptions,
): (request: Request) => Promise<Response> {
  const allowedOrigins = new Set(options.allowedOrigins.map((value) => {
    const parsed = new URL(value);
    if (parsed.origin !== value || (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1")) {
      throw new Error("Auth allowedOrigins must contain exact HTTPS origins (localhost is allowed for development).");
    }
    return parsed.origin;
  }));
  if (allowedOrigins.size === 0) throw new Error("At least one trusted auth origin is required.");

  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;

    if (path === "/api/auth/login") {
      if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { Allow: "POST" });
      if (!isAllowedOrigin(request, allowedOrigins)) return json({ error: "Origin not allowed." }, 403);
      const body = await readJsonBody(request);
      if (!body.ok) return json({ error: "Invalid request body." }, body.status);
      if (!isLoginInput(body.value)) return json({ error: "Invalid request body." }, 400);

      try {
        const result = await auth.login(body.value);
        return json({ principal: result.principal }, 200, {
          "Set-Cookie": cookie(result.token, SESSION_MAX_AGE_SECONDS),
        });
      } catch (error) {
        if (error instanceof AuthenticationError) return json({ error: "Identifiants invalides ou accès indisponible." }, 401);
        if (error instanceof AuthenticationUnavailableError) return json({ error: "Service temporairement indisponible." }, 503);
        logUnexpectedAuthHandlerFailure("login", error);
        return json({ error: "Service temporairement indisponible." }, 503);
      }
    }

    if (path === "/api/auth/session") {
      if (request.method !== "GET") return json({ error: "Method not allowed." }, 405, { Allow: "GET" });
      const token = readSessionCookie(request.headers.get("Cookie"));
      if (!token) return json({ error: "Non authentifié." }, 401);
      try {
        const principal = await auth.authenticate(token);
        if (!principal) {
          return json({ error: "Non authentifié." }, 401, { "Set-Cookie": cookie("", 0) });
        }
        return json({
          principal: {
            userId: principal.userId,
            organizationId: principal.organizationId,
            membershipId: principal.membershipId,
          },
        });
      } catch (error) {
        if (!(error instanceof AuthenticationUnavailableError)) {
          logUnexpectedAuthHandlerFailure("session", error);
        }
        return json({ error: "Service temporairement indisponible." }, 503);
      }
    }

    if (path === "/api/auth/logout") {
      if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, { Allow: "POST" });
      if (!isAllowedOrigin(request, allowedOrigins)) return json({ error: "Origin not allowed." }, 403);
      const token = readSessionCookie(request.headers.get("Cookie"));
      if (token) {
        try {
          await auth.logout(token);
        } catch (error) {
          if (!(error instanceof AuthenticationUnavailableError)) {
            logUnexpectedAuthHandlerFailure("logout", error);
          }
          return json({ error: "Service temporairement indisponible." }, 503);
        }
      }
      return new Response(null, {
        status: 204,
        headers: {
          "Set-Cookie": cookie("", 0),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    }

    return json({ error: "Not found." }, 404);
  };
}
