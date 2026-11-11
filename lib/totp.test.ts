import assert from "node:assert/strict";
import { test } from "node:test";
import { hotp, totpMatches } from "./totp";

test("a six-digit code matches the known test secret", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(hotp(secret, 1), "287082");
  assert.equal(totpMatches(secret, "287082", 59_000), true);
  assert.equal(totpMatches(secret, "000000", 59_000), false);
  assert.equal(totpMatches(secret, "nope", 59_000), false);
});
