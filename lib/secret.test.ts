import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSecret, MIN_SECRET_LENGTH } from "./secret";

test("a missing, empty or blank session secret stops the app", () => {
  for (const bad of [undefined, null, "", "   "]) {
    assert.throws(() => checkSecret(bad), /missing/);
  }
});

test("the old sample secret is refused, even with spaces around it", () => {
  assert.throws(() => checkSecret("mavren-sample-door-change-before-a-company"), /retired/);
  assert.throws(() => checkSecret("  mavren-sample-door-change-before-a-company \n"), /retired/);
});

test("a short secret is refused and a long one is kept as given", () => {
  assert.throws(() => checkSecret("x".repeat(MIN_SECRET_LENGTH - 1)), /too short/);
  const good = "k".repeat(MIN_SECRET_LENGTH);
  assert.equal(checkSecret(good), good);
  assert.equal(checkSecret(` ${good}\n`), good);
});

import { checkSetupKey } from "./secret";

test("claiming the owner seat needs the setup key, and production refuses without one", () => {
  const key = "s".repeat(MIN_SECRET_LENGTH);
  assert.equal(checkSetupKey(key, key, true), null);
  assert.equal(checkSetupKey(key, `  ${key}\n`, true), null);
  assert.match(checkSetupKey(key, "wrong", true) ?? "", /wrong/);
  assert.match(checkSetupKey(key, "", false) ?? "", /wrong/);
  assert.match(checkSetupKey(undefined, key, true) ?? "", /no setup key/);
  assert.match(checkSetupKey("", key, true) ?? "", /no setup key/);
  assert.equal(checkSetupKey(undefined, "", false), null);
  assert.match(checkSetupKey("short", "short", true) ?? "", /too short/);
});
