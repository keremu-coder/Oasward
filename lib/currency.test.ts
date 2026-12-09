import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMinor, isCurrencyCode, minorDigits, parseMajor } from "./currency";

test("minor digits: two by default, zero, three and four where ISO says so", () => {
  assert.equal(minorDigits("NGN"), 2);
  assert.equal(minorDigits("USD"), 2);
  assert.equal(minorDigits("JPY"), 0);
  assert.equal(minorDigits("XOF"), 0);
  assert.equal(minorDigits("KWD"), 3);
  assert.equal(minorDigits("CLF"), 4);
  assert.throws(() => minorDigits("naira"));
  assert.equal(isCurrencyCode("NGN"), true);
  assert.equal(isCurrencyCode("ngn"), false);
});

test("parsing is exact for each scale and refuses extra precision", () => {
  assert.equal(parseMajor("1,250.5", "NGN"), 125050n);
  assert.equal(parseMajor("0.01", "NGN"), 1n);
  assert.equal(parseMajor("1000", "JPY"), 1000n);
  assert.throws(() => parseMajor("1000.5", "JPY"), /amount_too_precise/);
  assert.equal(parseMajor("1.005", "KWD"), 1005n);
  assert.throws(() => parseMajor("1.0051", "KWD"), /amount_too_precise/);
  assert.throws(() => parseMajor("10.001", "NGN"), /amount_too_precise/);
  for (const bad of ["", "-5", "+5", "1e3", "NaN", "1.2.3", "abc", "0x10"]) assert.throws(() => parseMajor(bad, "NGN"), /amount_invalid/, bad);
});

test("floating point traps do not appear: 0.1 + 0.2 style and very large amounts stay exact", () => {
  assert.equal(parseMajor("0.29", "NGN"), 29n);
  assert.equal(parseMajor("19.99", "USD") * 100n, 199900n);
  assert.equal(parseMajor("999999999999999.99", "NGN"), 99999999999999999n);
  assert.equal(formatMinor(99999999999999999n, "NGN"), "999,999,999,999,999.99");
});

test("formatting uses the right digits for each currency and round-trips", () => {
  assert.equal(formatMinor(125050n, "NGN"), "1,250.50");
  assert.equal(formatMinor(5n, "NGN"), "0.05");
  assert.equal(formatMinor(1000n, "JPY"), "1,000");
  assert.equal(formatMinor(1005n, "KWD"), "1.005");
  assert.equal(formatMinor(1n, "KWD"), "0.001");
  assert.equal(formatMinor(-250n, "NGN"), "-2.50");
  assert.equal(formatMinor(123456, "USD", false), "1234.56");
  for (const [text, code] of [["12.34", "USD"], ["7", "JPY"], ["0.001", "KWD"], ["1,234,567.89", "NGN"]] as const) {
    assert.equal(formatMinor(parseMajor(text, code), code), text);
  }
});
