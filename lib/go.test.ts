import { test } from "node:test";
import assert from "node:assert/strict";
import { isInsidePath } from "../app/go";

test("paths inside the app move without a reload; everything else stays an ordinary link", () => {
  assert.equal(isInsidePath("/payables"), true);
  assert.equal(isInsidePath("/held-payments?x=1"), true);
  assert.equal(isInsidePath("//evil.example"), false);
  assert.equal(isInsidePath("https://example.com"), false);
  assert.equal(isInsidePath("mailto:a@b.c"), false);
  assert.equal(isInsidePath("#top"), false);
});
