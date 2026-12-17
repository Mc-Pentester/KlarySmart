const UUID_HEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Stable human-readable identifier derived from the immutable UUID. */
export function studentIdentificationCode(id: string): string {
  if (!UUID_HEX.test(id)) throw new Error("Identifiant élève invalide.");
  return "KLS-" + id.replaceAll("-", "").toUpperCase();
}
