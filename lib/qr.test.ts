import assert from "node:assert/strict";
import { test } from "node:test";
import { otpauthUri, qrModules } from "./qr";
import { randomSecret } from "./totp";

test("the otpauth address is time based, SHA-1, six digits, thirty seconds, and carries the key and the name", () => {
  const uri = otpauthUri("JBSWY3DPEHPK3PXP", "Chinedu Okafor");
  assert.ok(uri.startsWith("otpauth://totp/Oasward%3AChinedu%20Okafor?"));
  const query = new URL(uri).searchParams;
  assert.equal(query.get("secret"), "JBSWY3DPEHPK3PXP");
  assert.equal(query.get("issuer"), "Oasward");
  assert.equal(query.get("algorithm"), "SHA1");
  assert.equal(query.get("digits"), "6");
  assert.equal(query.get("period"), "30");
});

test("the picture is a square with the three corner finder patterns, and the same text gives the same picture", () => {
  const text = otpauthUri(randomSecret(), "owner");
  const a = qrModules(text);
  const b = qrModules(text);
  assert.deepEqual(a, b);
  const n = a.length;
  assert.ok(n >= 21 && (n - 17) % 4 === 0 && a.every((row) => row.length === n));
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const ring = i === 0 || i === 6 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4);
      assert.equal(a[r0 + i][c0 + j], ring);
    }
  }
  assert.equal(a[n - 8][8], true, "the always-dark module");
});

test("a longer name makes a bigger picture, and text over 213 bytes is refused rather than cut", () => {
  assert.ok(qrModules("x".repeat(100)).length > qrModules("x".repeat(10)).length);
  assert.equal(qrModules("x".repeat(213)).length, 17 + 4 * 10);
  assert.throws(() => qrModules("x".repeat(214)), /Too long/);
});
