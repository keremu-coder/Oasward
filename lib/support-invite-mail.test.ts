import assert from "node:assert/strict";
import { test } from "node:test";
import { inviteEmail, inviteLink } from "./support-invite-mail";

const token = "A".repeat(43);

test("the token is in the link fragment, never in the query or the path", () => {
  const link = inviteLink("https://oasward.com/", token);
  assert.equal(link, `https://oasward.com/platform-support#invite=${token}`);
  assert.ok(!link.includes("?"), "no query string");
  assert.equal(new URL(link).search, "");
  assert.equal(new URL(link).pathname, "/platform-support");
});

test("the message carries the link once, says how long it lasts, and keeps the token out of the subject", () => {
  const mail = inviteEmail({ origin: "https://oasward.com", token, name: "Ada Obi", hours: 24 });
  assert.ok(!mail.subject.includes(token));
  assert.equal(mail.text.split(token).length - 1, 1, "the token appears once");
  assert.match(mail.text, /24 hours/);
  assert.match(inviteEmail({ origin: "https://oasward.com", token, name: "Ada", hours: 1 }).text, /1 hour[^s]/);
  assert.match(mail.text, /not expecting this/);
});
