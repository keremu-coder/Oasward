import { createHash, timingSafeEqual } from "crypto";

// The key that signs every sign-in cookie. It must never be written in the source.
// A copy of the old sample value is kept here only so it can be refused.
const RETIRED = ["mavren-sample-door-change-before-a-company"];

export const MIN_SECRET_LENGTH = 32;

export function checkSecret(value: string | undefined | null): string {
  const text = (value ?? "").trim();
  if (!text) throw new Error("The session secret is missing. Nothing was opened.");
  if (RETIRED.includes(text)) throw new Error("The session secret is a retired sample value. Nothing was opened.");
  if (text.length < MIN_SECRET_LENGTH) {
    throw new Error(`The session secret is too short. Use at least ${MIN_SECRET_LENGTH} characters. Nothing was opened.`);
  }
  return text;
}

/**
 * The first person to reach a fresh book can claim the owner seat, so claiming needs a setup key that
 * only the person who deployed it knows. In production a missing key refuses the claim.
 * Returns a sentence when the claim must be refused, or null when it may go on.
 */
export function checkSetupKey(expected: string | undefined, given: string, production: boolean): string | null {
  const want = (expected ?? "").trim();
  if (!want) {
    return production ? "This book has no setup key. Set MAVREN_SETUP_TOKEN on the server, then try again." : null;
  }
  if (want.length < MIN_SECRET_LENGTH) {
    return `The setup key on the server is too short. Use at least ${MIN_SECRET_LENGTH} characters.`;
  }
  const left = createHash("sha256").update(given.trim()).digest();
  const right = createHash("sha256").update(want).digest();
  if (!timingSafeEqual(left, right)) return "That setup key is wrong.";
  return null;
}
