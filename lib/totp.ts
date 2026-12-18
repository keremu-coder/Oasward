import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { codeOk, hashSecretCode, isHashed } from "./codehash";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function randomSecret(): string {
  const bytes = randomBytes(20);
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 5) {
    out += ALPHABET[Number.parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  }
  return out;
}

export function base32Decode(secret: string): Buffer {
  const clean = secret.replace(/=+$/g, "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const char of clean) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) continue;
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function hotp(secret: string, counter: number): string {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", base32Decode(secret)).update(buffer).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const bin = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

export function totp(secret: string, at = Date.now()): string {
  return hotp(secret, Math.floor(at / 30_000));
}

/** The 30-second time-step a typed code belongs to (within one step either side of `at`), or null when it matches none. */
export function totpStep(secret: string, token: string, at = Date.now()): number | null {
  const clean = token.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const counter = Math.floor(at / 30_000);
  for (const skew of [0, -1, 1]) if (hotp(secret, counter + skew) === clean) return counter + skew;
  return null;
}

export function totpMatches(secret: string, token: string, at = Date.now()): boolean {
  return totpStep(secret, token, at) !== null;
}

/** The older, fast hash. Kept so that spare codes made before the stronger ones still verify. Do not use it for new spare codes. */
export function hashCode(code: string): string {
  return createHash("sha256").update(code.replace(/-/g, "").toUpperCase()).digest("hex");
}

const SPARE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const STRONG_SHAPE = /^[A-HJ-NP-Z2-9]{16}$/;

function plain(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

/** A spare code kept as a salted, slow hash (scrypt), for the stronger 16-character codes. */
export function hashSpare(code: string): string {
  return hashSecretCode(plain(code));
}

/** True when the stored value is a strong (scrypt) spare-code hash, false for an older fast one. */
export function isStrongSpareHash(stored: string): boolean {
  return isHashed(stored);
}

/**
 * Whether a typed code matches a stored spare-code hash, old format or new.
 * Input that cannot be the format the stored hash was made from is refused without any hashing, so six typed numbers
 * never cost a slow hash and the older codes keep working exactly as before.
 */
export function codeMatches(hash: string, code: string): boolean {
  const typed = plain(code);
  if (isHashed(hash)) return STRONG_SHAPE.test(typed) && codeOk(hash, typed);
  // The older fast hash is also what the recovery key and invitation codes use, so it is compared exactly as it always was.
  const next = Buffer.from(hashCode(code));
  const prev = Buffer.from(hash);
  return next.length === prev.length && timingSafeEqual(next, prev);
}

/** The older spare code: eight hex characters, 32 bits. Kept only so tests can make the old shape. New codes use strongSpareCode. */
export function legacySpareCode(): string {
  const raw = randomBytes(4).toString("hex").toUpperCase();
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** A spare code of sixteen characters from a 32-letter-and-number alphabet (80 bits), written as four groups of four. */
export function strongSpareCode(): string {
  const bytes = randomBytes(16);
  const chars = Array.from(bytes, (byte) => SPARE_ALPHABET[byte & 31]).join("");
  return chars.match(/.{4}/g)!.join("-");
}

/** How many 30-second steps the phone's clock is ahead (positive) or behind (negative) the server's, judged from numbers made by this key.
 *  Looks up to 2880 steps (one day) each way, which covers a wrong time zone. Null when no step fits, which means the app holds a different key. Used only to explain a refusal, never to accept one. */
export function clockSkew(secret: string, token: string, at = Date.now()): number | null {
  const clean = token.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const counter = Math.floor(at / 30_000);
  for (let step = 0; step <= 2880; step++) {
    if (hotp(secret, counter + step) === clean) return step;
    if (step > 0 && hotp(secret, counter - step) === clean) return -step;
  }
  return null;
}
