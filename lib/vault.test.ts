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
  const flipped = body.slice(0, -1) + (body.endsWith("a") ? "b" : "a");
  assert.equal(openBox(`${version}.${iv}.${tag}.${flipped}`, key), null);
  assert.notEqual(lockBox('{"held":1}', key), sealed);
});
