import assert from "node:assert/strict";
import { test } from "node:test";
import { cronAllowed } from "./support-sweep.server";

const secret = "s".repeat(40);

test("only the exact bearer secret is accepted", () => {
  assert.equal(cronAllowed(`Bearer ${secret}`, secret), true);
  assert.equal(cronAllowed(`Bearer ${secret}x`, secret), false);
  assert.equal(cronAllowed(`bearer ${secret}`, secret), false);
  assert.equal(cronAllowed(secret, secret), false);
  assert.equal(cronAllowed(null, secret), false);
  assert.equal(cronAllowed("", secret), false);
});

test("with no secret, or a short one, everyone is refused", () => {
  assert.equal(cronAllowed("Bearer ", ""), false);
  assert.equal(cronAllowed("Bearer ", undefined), false);
  assert.equal(cronAllowed("Bearer short", "short"), false);
});
