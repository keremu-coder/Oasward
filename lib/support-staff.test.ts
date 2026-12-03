import assert from "node:assert/strict";
import test from "node:test";
import { refusal } from "./support-staff.server";

test("database refusals become plain words with the right status", () => {
  assert.equal(refusal(new Error("staff_session_invalid")).status, 401);
  const stale = refusal(new Error("error: staff_session_stale"));
  assert.equal(stale.status, 403);
  assert.equal(stale.stale, true);
  assert.equal(refusal(new Error("staff_last_passkey")).status, 400);
  assert.equal(refusal(new Error("support_invite_not_available")).status, 409);
});

test("an unknown failure says nothing was changed and leaks no detail", () => {
  const out = refusal(new Error("connection to server at 10.0.0.1 failed: password authentication failed"));
  assert.equal(out.status, 503);
  assert.match(out.error, /Nothing was changed/);
  assert.doesNotMatch(out.error, /10\.0\.0\.1|password/);
  assert.equal(out.stale, undefined);
});

test("the invitation refusal does not say whether the address is staff or already invited", () => {
  const out = refusal(new Error("support_invite_not_available"));
  assert.doesNotMatch(out.error, /already|exists|staff member|open invitation/i);
});
