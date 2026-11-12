import { randomBytes, scryptSync, timingSafeEqual } from "crypto";

// Codes are kept as salted hashes, never as the code itself.
const PREFIX = "scrypt$";

export function hashSecretCode(code: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(code, salt, 32);
  return `${PREFIX}${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function isHashed(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

export function codeOk(stored: string | undefined, given: string): boolean {
  if (!stored) return false;
  if (!isHashed(stored)) {
    // An old record that still holds the plain code. The caller re-saves it as a hash after a match.
    const left = Buffer.from(stored);
    const right = Buffer.from(given);
    return left.length === right.length && timingSafeEqual(left, right);
  }
  const [, saltHex, hashHex] = stored.split("$");
  if (!saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, "hex");
  const salt = Buffer.from(saltHex, "hex");
  if (want.length < 16 || salt.length < 8) return false;
  const got = scryptSync(given, salt, want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

const COMMON = new Set(["password", "12345678", "123456789", "1234567890", "qwertyui", "11111111", "00000000", "abcd1234", "mavren123"]);

/** A sentence when the code is too weak to accept, or null when it is fine. */
export function codeProblem(who: "owner" | "other", raw: string): string | null {
  const code = raw.trim();
  const least = who === "owner" ? 8 : 6;
  if (code.length < least) return `The code needs at least ${least} characters.`;
  if (code.length > 64) return "The code is too long. Use 64 characters or fewer.";
  if (/^(.)\1+$/.test(code)) return "A code made of one repeated character is too easy to guess.";
  const lower = code.toLowerCase();
  if ("0123456789".includes(lower) || "9876543210".includes(lower)) return "A run of numbers in order is too easy to guess.";
  if (COMMON.has(lower)) return "That code is too common. Choose another.";
  return null;
}
