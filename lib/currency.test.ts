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
  assert.equal(parseMajor("1,250.5", "NGN"), BigInt(125050));
  assert.equal(parseMajor("0.01", "NGN"), BigInt(1));
  assert.equal(parseMajor("1000", "JPY"), BigInt(1000));
  assert.throws(() => parseMajor("1000.5", "JPY"), /amount_too_precise/);
  assert.equal(parseMajor("1.005", "KWD"), BigInt(1005));
  assert.throws(() => parseMajor("1.0051", "KWD"), /amount_too_precise/);
  assert.throws(() => parseMajor("10.001", "NGN"), /amount_too_precise/);
  for (const bad of ["", "-5", "+5", "1e3", "NaN", "1.2.3", "abc", "0x10"]) assert.throws(() => parseMajor(bad, "NGN"), /amount_invalid/, bad);
});

test("floating point traps do not appear: 0.1 + 0.2 style and very large amounts stay exact", () => {
  assert.equal(parseMajor("0.29", "NGN"), BigInt(29));
  assert.equal(parseMajor("19.99", "USD") * BigInt(100), BigInt(199900));
  assert.equal(parseMajor("999999999999999.99", "NGN"), BigInt("99999999999999999"));
  assert.equal(formatMinor(BigInt("99999999999999999"), "NGN"), "999,999,999,999,999.99");
});

test("formatting uses the right digits for each currency and round-trips", () => {
  assert.equal(formatMinor(BigInt(125050), "NGN"), "1,250.50");
  assert.equal(formatMinor(BigInt(5), "NGN"), "0.05");
  assert.equal(formatMinor(BigInt(1000), "JPY"), "1,000");
  assert.equal(formatMinor(BigInt(1005), "KWD"), "1.005");
  assert.equal(formatMinor(BigInt(1), "KWD"), "0.001");
  assert.equal(formatMinor(BigInt("-250"), "NGN"), "-2.50");
  assert.equal(formatMinor(123456, "USD", false), "1234.56");
  for (const [text, code] of [["12.34", "USD"], ["7", "JPY"], ["0.001", "KWD"], ["1,234,567.89", "NGN"]] as const) {
    assert.equal(formatMinor(parseMajor(text, code), code), text);
  }
});
