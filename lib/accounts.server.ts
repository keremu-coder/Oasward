// Sealed bank account numbers.
// With OASWARD_ACCOUNT_KEY set, a 10-digit account number is stored as `v1.<last four>.<token>`. The token is AES-256-GCM
// with an IV taken from a keyed hash of the number, separately for each company. So the same number inside one company always gives the
// same token (the database can still see that two people share an account) but the database and its backups cannot read it.
// Without the key, numbers are stored as before and `accountSealing()` says "off" so the owner can see it.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync } from "node:crypto";

const PLAIN = /^[0-9]{10}$/;
const SEALED = /^v1\.[0-9]{4}\.[A-Za-z0-9_-]{40,80}$/;

function master(name = "OASWARD_ACCOUNT_KEY"): Buffer | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes (64 hex characters or base64).`);
  return key;
}

function keys(tenant: string, key: Buffer): { enc: Buffer; mac: Buffer } {
  const okm = Buffer.from(hkdfSync("sha256", key, Buffer.from(tenant, "utf8"), "oasward-account-v1", 64));
  return { enc: okm.subarray(0, 32), mac: okm.subarray(32) };
}

export function accountSealing(): "on" | "off" {
  return master() ? "on" : "off";
}

export function isSealed(value: string): boolean {
  return SEALED.test(value);
}

/** Digits in, stored form out. Plain digits pass through when no key is set. */
export function sealAccount(tenant: string, digits: string, keyName = "OASWARD_ACCOUNT_KEY"): string {
  if (SEALED.test(digits)) return digits;
  if (!PLAIN.test(digits)) throw new Error("The account number must be 10 digits.");
  const key = master(keyName);
  if (!key) return digits;
  const { enc, mac } = keys(tenant, key);
  const iv = createHmac("sha256", mac).update(digits).digest().subarray(0, 12);
  const cipher = createCipheriv("aes-256-gcm", enc, iv);
  const body = Buffer.concat([cipher.update(digits, "utf8"), cipher.final()]);
  const token = Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url");
  return `v1.${digits.slice(-4)}.${token}`;
}

/** Stored form in, digits out. Only for the few places that must show or send the full number. */
export function openAccount(tenant: string, stored: string, keyName = "OASWARD_ACCOUNT_KEY"): string {
  if (PLAIN.test(stored)) return stored;
  if (!SEALED.test(stored)) throw new Error("This is not an account number.");
  const key = master(keyName);
  if (!key) throw new Error("The account key is missing, so this number cannot be opened.");
  const raw = Buffer.from(stored.split(".")[2], "base64url");
  const { enc } = keys(tenant, key);
  const decipher = createDecipheriv("aes-256-gcm", enc, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString("utf8");
}

export function last4(stored: string): string {
  return stored.startsWith("v1.") ? stored.split(".")[1] : stored.slice(-4);
}
