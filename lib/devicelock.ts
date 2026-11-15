// The copy of the book kept on a phone or laptop so a yard with no signal can keep working.
// It is sealed with a key made from a PIN the person chooses on that device. Without the PIN it is noise.
// The PIN is never sent anywhere and never stored. Forgetting it means clearing the copy and syncing again.

const ITERATIONS = 210_000;
const LABEL = "oasward-yard-v2";
const text = new TextEncoder();
const plain = new TextDecoder();

export type Sealed = { v: 2; salt: string; iv: string; data: string };

export function isSealed(value: unknown): value is Sealed {
  const v = value as Sealed | null;
  return Boolean(v && typeof v === "object" && v.v === 2 && typeof v.salt === "string" && typeof v.iv === "string" && typeof v.data === "string");
}

/** Six to twelve digits. Counters on a basic phone can type digits, and six digits is the least that is worth having. */
export function validPin(pin: string): boolean {
  return /^[0-9]{6,12}$/.test(pin);
}

/** Seconds to wait before another try, after this many wrong PINs in a row. Five free tries, then it doubles up to 15 minutes. */
export function waitAfter(misses: number): number {
  if (misses < 5) return 0;
  return Math.min(900, 30 * 2 ** (misses - 5));
}

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return btoa(out);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const bin = atob(value);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function newSalt(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveKey(pin: string, salt: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", text.encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromBase64(salt), iterations: ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealWith(key: CryptoKey, salt: string, value: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(LABEL) }, key, text.encode(JSON.stringify(value)));
  return { v: 2, salt, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/** The value, or null when the key is wrong or the record was changed. */
export async function openWith<T>(key: CryptoKey, sealed: Sealed): Promise<T | null> {
  try {
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv), additionalData: text.encode(LABEL) }, key, fromBase64(sealed.data));
    return JSON.parse(plain.decode(data)) as T;
  } catch {
    return null;
  }
}
