import assert from "node:assert/strict";
import { test } from "node:test";
import { fromAddress, mailLimit } from "./alert.server";

test("a from-address can be a plain box or a name and a box", () => {
  assert.deepEqual(fromAddress("Oasward <onboarding@resend.dev>"), { name: "Oasward", email: "onboarding@resend.dev" });
  assert.deepEqual(fromAddress("owner@company.com"), { name: "Oasward", email: "owner@company.com" });
  assert.equal(fromAddress("not an email"), null);
});

test("the shared Resend address is named as a limit", () => {
  const previous = process.env.OASWARD_ALERT_FROM;
  process.env.OASWARD_ALERT_FROM = "Oasward <onboarding@resend.dev>";
  assert.match(mailLimit() ?? "", /only the Resend account/);
  process.env.OASWARD_ALERT_FROM = "alerts@company.com";
  assert.equal(mailLimit(), null);
  if (previous === undefined) delete process.env.OASWARD_ALERT_FROM;
  else process.env.OASWARD_ALERT_FROM = previous;
});
