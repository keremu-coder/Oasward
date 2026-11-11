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
