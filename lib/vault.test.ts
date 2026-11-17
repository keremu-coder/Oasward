import assert from "node:assert/strict";
import { test } from "node:test";
import { lockBox, newDataKey, openBox } from "./vault";

test("the record is unreadable without the key, and a changed byte fails", () => {
  const key = newDataKey();
  const sealed = lockBox('{"held":1}', key);
  assert.equal(sealed.startsWith("v1."), true);
  assert.equal(openBox(sealed, key), '{"held":1}');
  assert.equal(openBox(sealed, newDataKey()), null);
  const [version, iv, tag, body] = sealed.split(".");
  // Flip the first character: the last one can hold padding bits that decode the same.
  const flipped = (body.startsWith("a") ? "b" : "a") + body.slice(1);
  assert.equal(openBox(`${version}.${iv}.${tag}.${flipped}`, key), null);
  assert.notEqual(lockBox('{"held":1}', key), sealed);
});

import { companyKey, isSealed, lockBoxFor, openAny, openBoxFor, scopeOfSealed } from "./vault";

test("a rotated key still opens old records, and the old key alone does not open new ones", () => {
  const oldKey = newDataKey();
  const newKey = newDataKey();
  const sealedOld = lockBox('{"a":1}', oldKey);
  const sealedNew = lockBox('{"b":2}', newKey);
  assert.equal(openAny(sealedOld, [newKey, oldKey]), '{"a":1}');
  assert.equal(openAny(sealedNew, [newKey, oldKey]), '{"b":2}');
  assert.equal(openAny(sealedNew, [oldKey]), null);
  assert.equal(openAny(sealedOld, [newKey]), null);
});

test("each company has its own key and a company record cannot be moved to another company", () => {
  const master = newDataKey();
  assert.notDeepEqual(companyKey(master, "co-11111111"), companyKey(master, "co-22222222"));
  assert.deepEqual(companyKey(master, "home"), companyKey(master, "home"));
  const sealed = lockBoxFor('{"held":9}', master, "co-11111111");
  assert.equal(sealed.startsWith("v2."), true);
  assert.equal(isSealed(sealed), true);
  assert.equal(scopeOfSealed(sealed), "co-11111111");
  assert.equal(scopeOfSealed(lockBox("x", master)), null);
  assert.equal(openBoxFor(sealed, master), '{"held":9}');
  assert.equal(openBoxFor(sealed, newDataKey()), null);
  const parts = sealed.split(".");
  const moved = [parts[0], Buffer.from("co-22222222").toString("base64url"), ...parts.slice(2)].join(".");
  assert.equal(openBoxFor(moved, master), null);
  assert.equal(openAny(sealed, [newDataKey(), master]), '{"held":9}');
});
