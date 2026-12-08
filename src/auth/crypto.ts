import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";

const KEY_LENGTH = 64;
const SCRYPT_N = 1 << 14;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const MAXMEM = 64 * 1024 * 1024;
const DUMMY_PASSWORD_HASH =
  "scrypt$16384$8$1$a2xhcnlzbWFydC1hdXRoLWR1bW15LXNhbHQ$qj4d_1VfWJRmBnOOdhf4v6yNhnxWKQTisboxyGW_Hm8Qy0pe87jJdqzjBlVNX8lA6xb3h80GeUDZbEvVi70TNQ";

function deriveKey(password: string, salt: Buffer, cost: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      KEY_LENGTH,
      { N: cost, r: SCRYPT_R, p: SCRYPT_P, maxmem: MAXMEM },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 1024) {
    throw new Error("Password must contain at least 12 characters and at most 1024 UTF-8 bytes.");
  }

  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, SCRYPT_N);
  return [
    "scrypt",
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  const parts = encodedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const cost = Number(parts[1]);
  const blockSize = Number(parts[2]);
  const parallelization = Number(parts[3]);
  if (
    !Number.isInteger(cost) ||
    cost < 1 << 14 ||
    cost > 1 << 15 ||
    (cost & (cost - 1)) !== 0 ||
    blockSize !== SCRYPT_R ||
    parallelization !== SCRYPT_P
  ) return false;

  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false;

    const actual = await deriveKey(password, salt, cost);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function verifyPasswordOrDummy(
  password: string,
  encodedHash: string | null,
): Promise<boolean> {
  const matches = await verifyPassword(password, encodedHash ?? DUMMY_PASSWORD_HASH);
  return encodedHash !== null && matches;
}

export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function hashRateLimitKey(email: string, organizationSlug: string): string {
  return createHash("sha256")
    .update(`${email}\0${organizationSlug}`, "utf8")
    .digest("hex");
}
