// Which errors are recorded as refused security attempts. Errors are shaped exactly as the real pg driver gives them (verified against PostgreSQL by db/tests/87).
import assert from "node:assert/strict";
import { test } from "node:test";
import { isSecurityRefusal, reasonCode, recordHealth, recordIfRefused } from "./securityaudit.server";

const raised = (message: string) => Object.assign(new Error(message), { code: "P0001" });
const total = () => recordHealth.written + recordHealth.duplicate + recordHealth.notInstalled + recordHealth.lost;
const TENANT = "00000000-0000-4000-8000-000000000001";

test("every deliberate refusal the database raises is a security refusal, with its real reason (ATTACK: with SQLSTATE P0001 none of them were)", () => {
  for (const word of ["payment_frozen", "permission_denied", "separation_of_duties", "owner_authority_required", "fresh_authentication_required"]) {
    assert.equal(isSecurityRefusal(raised(`${word}: refused`)), true, word);
    assert.equal(reasonCode(raised(`${word}: refused`)), word);
  }
});

test("an ordinary failure is not recorded as a security attempt", () => {
  for (const error of [raised("payment_not_open: not in that state"), Object.assign(new Error("division by zero"), { code: "22012" }), new Error("socket hang up")]) {
    assert.equal(isSecurityRefusal(error), false);
  }
});

test("recordIfRefused tries to write a record for a refusal, and does nothing at all for any other failure", async () => {
  const before = total();
  await recordIfRefused(TENANT, null, { type: "payment", ref: "p-1" }, raised("payment_not_open: nope"));
  await recordIfRefused(TENANT, null, { type: "payment", ref: "p-1" }, new Error("socket hang up"));
  assert.equal(total(), before, "no attempt to record an ordinary failure");
  // Not a database here, so the write is counted as lost (never thrown): proof that the refusal path reached the recorder.
  await recordIfRefused(TENANT, null, { type: "payment", ref: "p-1" }, raised("payment_frozen: frozen"));
  assert.equal(total(), before + 1, "the refusal reached the recorder exactly once");
});
