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
