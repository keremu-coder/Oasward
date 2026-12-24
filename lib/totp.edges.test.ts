// Pins the exact behaviour of the six-number check. Found by mutation testing: 140 changed versions of totp.ts and ratelimit.ts passed the old tests.
import assert from "node:assert/strict";
import { test } from "node:test";
import { base32Decode, clockSkew, hotp, randomSecret, totp, totpMatches, totpStep } from "./totp";

const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // RFC 4226 test key "12345678901234567890"
const RFC4226 = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
const AT = 119_000; // 30-second step 3

test("hotp gives the RFC 4226 test values, always six digits", () => {
  RFC4226.forEach((want, counter) => assert.equal(hotp(SECRET, counter), want));
  let leadingZero = 0;
  for (let counter = 0; counter < 400; counter++) {
    const code = hotp(SECRET, counter);
    assert.match(code, /^\d{6}$/);
    if (code.startsWith("0")) leadingZero++;
  }
  assert.ok(leadingZero > 0, "the sample includes codes that need zero padding");
});

test("totp changes exactly on a 30-second boundary", () => {
  assert.equal(totp(SECRET, 29_999), RFC4226[0]);
  assert.equal(totp(SECRET, 30_000), RFC4226[1]);
  assert.equal(totp(SECRET, 59_999), RFC4226[1]);
  assert.equal(totp(SECRET, 60_000), RFC4226[2]);
});

test("a code is accepted one step either side, never two, and the step it belongs to is reported", () => {
  assert.equal(totpStep(SECRET, RFC4226[3], AT), 3, "this step");
  assert.equal(totpStep(SECRET, RFC4226[2], AT), 2, "one step behind");
  assert.equal(totpStep(SECRET, RFC4226[4], AT), 4, "one step ahead");
  assert.equal(totpStep(SECRET, RFC4226[1], AT), null, "two behind");
  assert.equal(totpStep(SECRET, RFC4226[5], AT), null, "two ahead");
  assert.equal(totpMatches(SECRET, RFC4226[4], AT), true);
  assert.equal(totpMatches(SECRET, RFC4226[5], AT), false);
});

test("only exactly six digits are looked at; spaces are ignored, anything else is refused", () => {
  const good = RFC4226[3];
  assert.equal(totpStep(SECRET, ` ${good.slice(0, 3)} ${good.slice(3)} `, AT), 3);
  for (const bad of [`${good}0`, `0${good}`, good.slice(1), `${good}a`, `a${good}`, `${good}\u0000`, "", "      ", "abcdef", `${good.slice(0, 5)}x`]) {
    assert.equal(totpStep(SECRET, bad, AT), null, `refused: ${JSON.stringify(bad)}`);
  }
});

test("clockSkew reports how many steps ahead or behind the phone is, and null for a different key or a bad shape", () => {
  assert.equal(clockSkew(SECRET, RFC4226[3], AT), 0);
  assert.equal(clockSkew(SECRET, RFC4226[5], AT), 2);
  assert.equal(clockSkew(SECRET, RFC4226[1], AT), -2);
  assert.equal(clockSkew(SECRET, ` ${RFC4226[5]} `, AT), 2);
  assert.equal(clockSkew(SECRET, `${RFC4226[5]}0`, AT), null);
  assert.equal(clockSkew(SECRET, `x${RFC4226[5]}`, AT), null);
  assert.equal(clockSkew(SECRET, "abcdef", AT), null);
  const now = 1_800_000_000_000; // a realistic clock, so every step searched is a valid counter
  const step = Math.floor(now / 30_000);
  assert.equal(clockSkew(SECRET, hotp(SECRET, step + 2880), now), 2880, "a whole day ahead is still found");
  assert.equal(clockSkew(SECRET, hotp(SECRET, step - 2880), now), -2880, "and a whole day behind");
  assert.equal(clockSkew(SECRET, hotp(SECRET, step + 2881), now), null, "one step past the search is not");
  assert.equal(clockSkew(SECRET, hotp(SECRET, step - 2881), now), null);
});

test("base32 decoding ignores padding, case, spaces and dashes, and drops leftover bits", () => {
  const abc = Buffer.from("abc");
  assert.deepEqual(base32Decode("MFRGG==="), abc);
  assert.deepEqual(base32Decode("mfrgg"), abc);
  assert.deepEqual(base32Decode("MF RG-G"), abc);
  assert.deepEqual(base32Decode("MFRGGZDF"), Buffer.from("abcde"));
  assert.deepEqual(base32Decode(""), Buffer.alloc(0));
  assert.deepEqual(base32Decode("M"), Buffer.alloc(0));
});

test("a new secret is 32 characters of the base32 alphabet, decodes to 20 bytes, and is different each time", () => {
  const a = randomSecret();
  const b = randomSecret();
  assert.match(a, /^[A-Z2-7]{32}$/);
  assert.equal(base32Decode(a).length, 20);
  assert.notEqual(a, b);
  assert.equal(totpMatches(a, totp(a)), true);
});
