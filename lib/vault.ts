import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

export function lockBox(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${body.toString("base64url")}`;
}

export function openBox(sealed: string, key: Buffer): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    const plain = Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]);
    return plain.toString("utf8");
  } catch {
    return null;
  }
}

export function newDataKey(): Buffer {
  return randomBytes(32);
}

/**
 * One key for each company, made from the master key and the company's id.
 * A company's records open only with that company's key, so a key handed to one company's support
 * session never opens another company. Nothing extra is stored, so there is nothing to lose.
 */
export function companyKey(master: Buffer, scope: string): Buffer {
  return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), `oasward/company/v1/${scope}`, 32));
}

/**
 * v2 records name their company in the header and bind it into the seal, so a record cut out of
 * one company and pasted into another fails to open.
 */
export function lockBoxFor(plain: string, master: Buffer, scope: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", companyKey(master, scope), iv);
  cipher.setAAD(Buffer.from(scope, "utf8"));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2.${Buffer.from(scope, "utf8").toString("base64url")}.${iv.toString("base64url")}.${tag.toString("base64url")}.${body.toString("base64url")}`;
}

export function openBoxFor(sealed: string, master: Buffer): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 5 || parts[0] !== "v2") return null;
  try {
    const scope = Buffer.from(parts[1], "base64url").toString("utf8");
    const decipher = createDecipheriv("aes-256-gcm", companyKey(master, scope), Buffer.from(parts[2], "base64url"));
    decipher.setAAD(Buffer.from(scope, "utf8"));
    decipher.setAuthTag(Buffer.from(parts[3], "base64url"));
    const plain = Buffer.concat([decipher.update(Buffer.from(parts[4], "base64url")), decipher.final()]);
    return plain.toString("utf8");
  } catch {
    return null;
  }
}

/** True for any sealed record this build can read. */
export function isSealed(raw: string): boolean {
  return raw.startsWith("v1.") || raw.startsWith("v2.");
}

/**
 * Opens a record of either kind. The current key is tried first, then older keys kept for a rotation,
 * so changing the master key never locks records that were sealed under the old one.
 */
export function openAny(sealed: string, keys: Buffer[]): string | null {
  for (const key of keys) {
    const plain = sealed.startsWith("v2.") ? openBoxFor(sealed, key) : openBox(sealed, key);
    if (plain !== null) return plain;
  }
  return null;
}

/** The company a v2 record belongs to, or null for a v1 record. */
export function scopeOfSealed(sealed: string): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 5 || parts[0] !== "v2") return null;
  return Buffer.from(parts[1], "base64url").toString("utf8");
}
