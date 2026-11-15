import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveKey, isSealed, newSalt, openWith, sealWith, validPin, waitAfter } from "./devicelock";

test("a sealed copy opens with the same PIN and gives back exactly what was kept", async () => {
  const salt = newSalt();
  const key = await deriveKey("482913", salt);
  const kept = { ledger: { line: 50_000_000 }, person: { name: "Amaka Briggs" }, outbox: [1, 2] };
  const sealed = await sealWith(key, salt, kept);
  assert.ok(isSealed(sealed));
  assert.deepEqual(await openWith(await deriveKey("482913", salt), sealed), kept);
});

test("the sealed text does not contain what was kept", async () => {
  const salt = newSalt();
  const sealed = await sealWith(await deriveKey("482913", salt), salt, { name: "Harborlight Technical Services", amount: 49_750_000 });
  const everything = JSON.stringify(sealed);
  assert.equal(everything.includes("Harborlight"), false);
  assert.equal(everything.includes("49750000"), false);
});

test("a wrong PIN opens nothing", async () => {
  const salt = newSalt();
  const sealed = await sealWith(await deriveKey("482913", salt), salt, { secret: true });
  assert.equal(await openWith(await deriveKey("482914", salt), sealed), null);
  assert.equal(await openWith(await deriveKey("482913", newSalt()), sealed), null);
});

test("a copy that was changed on the device does not open", async () => {
  const salt = newSalt();
  const key = await deriveKey("482913", salt);
  const sealed = await sealWith(key, salt, { a: 1 });
  const flipped = { ...sealed, data: (sealed.data[0] === "A" ? "B" : "A") + sealed.data.slice(1) };
  assert.equal(await openWith(key, flipped), null);
});

test("two saves of the same thing are not the same bytes", async () => {
  const salt = newSalt();
  const key = await deriveKey("482913", salt);
  const a = await sealWith(key, salt, { a: 1 });
  const b = await sealWith(key, salt, { a: 1 });
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.data, b.data);
});

test("only six to twelve digits are accepted as a PIN", () => {
  for (const good of ["123456", "482913", "123456789012"]) assert.equal(validPin(good), true, good);
  for (const bad of ["", "12345", "1234567890123", "12345a", "12 456", "abcdef"]) assert.equal(validPin(bad), false, bad);
});

test("wrong PINs wait longer and longer, and never more than fifteen minutes", () => {
  assert.deepEqual([0, 1, 4].map(waitAfter), [0, 0, 0]);
  assert.equal(waitAfter(5), 30);
  assert.equal(waitAfter(6), 60);
  assert.equal(waitAfter(7), 120);
  assert.equal(waitAfter(30), 900);
});

test("a plain record is not mistaken for a sealed one", () => {
  assert.equal(isSealed({ ledger: {}, person: {} }), false);
  assert.equal(isSealed(null), false);
});
