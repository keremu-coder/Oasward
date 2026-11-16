import assert from "node:assert/strict";
import { test } from "node:test";
import { fromAddress, mailFrom, mailLimit } from "./alert.server";

test("a from-address can be a plain box or a name and a box", () => {
  assert.deepEqual(fromAddress("Oasward <onboarding@resend.dev>"), { name: "Oasward", email: "onboarding@resend.dev" });
  assert.deepEqual(fromAddress("owner@company.com"), { name: "Oasward", email: "owner@company.com" });
  assert.equal(fromAddress("not an email"), null);
});

test("the shared Resend address is replaced by the bought domain when a Resend key is set", () => {
  const previousFrom = process.env.OASWARD_ALERT_FROM;
  const previousKey = process.env.OASWARD_MAIL_KEY;
  process.env.OASWARD_ALERT_FROM = "Oasward <onboarding@resend.dev>";
  delete process.env.OASWARD_MAIL_KEY;
  assert.match(mailLimit() ?? "", /only the Resend account/);
  process.env.OASWARD_MAIL_KEY = "re_test";
  assert.deepEqual(mailFrom(), { name: "Oasward", email: "alerts@oasward.com" });
  assert.equal(mailLimit(), null);
  process.env.OASWARD_ALERT_FROM = "alerts@company.com";
  assert.deepEqual(mailFrom(), { name: "Oasward", email: "alerts@company.com" });
  if (previousFrom === undefined) delete process.env.OASWARD_ALERT_FROM;
  else process.env.OASWARD_ALERT_FROM = previousFrom;
  if (previousKey === undefined) delete process.env.OASWARD_MAIL_KEY;
  else process.env.OASWARD_MAIL_KEY = previousKey;
});
