const UUID_HEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Stable 8-character, ambiguity-resistant code derived from 40 random UUID bits. */
export function studentIdentificationCode(id: string): string {
  if (!UUID_HEX.test(id)) throw new Error("Identifiant élève invalide.");
  let value = BigInt("0x" + id.replaceAll("-", "").slice(0, 10));
  let suffix = "";
  for (let index = 0; index < 8; index += 1) {
    suffix = CODE_ALPHABET[Number(value & 31n)] + suffix;
    value >>= 5n;
  }
  return "KLS-" + suffix;
}
