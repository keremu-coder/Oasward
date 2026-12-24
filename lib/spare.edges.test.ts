// Pins how spare (recovery) codes are made and checked. Found by mutation testing of lib/totp.ts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { codeMatches, hashCode, hashSpare, isStrongSpareHash, legacySpareCode, strongSpareCode } from "./totp";

test("a new spare code is four groups of four characters with no look-alikes, and each one is different", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const code = strongSpareCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 200);
});

test("the older spare code is two groups of four hex characters", () => {
  for (let i = 0; i < 50; i++) assert.match(legacySpareCode(), /^[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.notEqual(legacySpareCode(), legacySpareCode());
});

test("the older fast hash ignores dashes and case and is plain SHA-256", () => {
  assert.equal(hashCode("ab12-cd34"), createHash("sha256").update("AB12CD34").digest("hex"));
  assert.equal(hashCode("AB12CD34"), hashCode("ab12-cd34"));
  assert.notEqual(hashCode("AB12CD35"), hashCode("AB12CD34"));
});

test("a strong spare code is stored as a salted slow hash, and matches however it is typed", () => {
  const code = strongSpareCode();
  const stored = hashSpare(code);
  assert.equal(isStrongSpareHash(stored), true);
  assert.notEqual(stored, hashSpare(code), "salted: the same code hashes differently each time");
  assert.equal(isStrongSpareHash(hashCode(code)), false);
  assert.equal(codeMatches(stored, code), true);
  assert.equal(codeMatches(stored, code.toLowerCase()), true);
  assert.equal(codeMatches(stored, code.replace(/-/g, " ")), true);
  assert.equal(codeMatches(stored, code.replace(/-/g, "")), true);
  const other = strongSpareCode();
  assert.equal(codeMatches(stored, other), false);
  assert.equal(codeMatches(stored, code.slice(0, 14)), false, "too short");
  assert.equal(codeMatches(stored, `${code}-AAAA`), false, "too long");
  assert.equal(codeMatches(stored, "123456"), false, "six typed numbers are refused");
  assert.equal(codeMatches(stored, ""), false);
});

test("an older spare code still matches, exactly, and a different or cut-off hash does not", () => {
  const code = legacySpareCode();
  const stored = hashCode(code);
  assert.equal(codeMatches(stored, code), true);
  assert.equal(codeMatches(stored, code.toLowerCase().replace("-", "")), true);
  assert.equal(codeMatches(stored, legacySpareCode()), false);
  assert.equal(codeMatches(stored.slice(0, 40), code), false, "a shorter stored value never matches");
  assert.equal(codeMatches(`${stored}00`, code), false, "a longer stored value never matches");
  assert.equal(codeMatches(stored, ""), false);
});
