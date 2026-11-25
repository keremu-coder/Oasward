import assert from "node:assert/strict";
import test from "node:test";
import { accountSealing, isSealed, last4, openAccount, sealAccount } from "./accounts.server";

const KEY = "11".repeat(32);
const T1 = "6f1f1b0e-0000-4000-8000-000000000001";
const T2 = "6f1f1b0e-0000-4000-8000-000000000002";

test("without a key numbers stay plain and sealing reports off", () => {
  delete process.env.OASWARD_ACCOUNT_KEY;
  assert.equal(accountSealing(), "off");
  assert.equal(sealAccount(T1, "0123456789"), "0123456789");
});

test("with a key a number is sealed, repeatable inside a company, and opens again", () => {
  process.env.OASWARD_ACCOUNT_KEY = KEY;
  assert.equal(accountSealing(), "on");
  const a = sealAccount(T1, "0123456789");
  assert.ok(isSealed(a));
  assert.ok(!a.includes("0123456789"));
  assert.equal(last4(a), "6789");
  assert.equal(sealAccount(T1, "0123456789"), a);
  assert.equal(openAccount(T1, a), "0123456789");
  assert.notEqual(sealAccount(T1, "0123456780"), a);
});

test("another company gets a different value for the same number, and cannot open it", () => {
  process.env.OASWARD_ACCOUNT_KEY = KEY;
  const a = sealAccount(T1, "0123456789");
  assert.notEqual(sealAccount(T2, "0123456789"), a);
  assert.throws(() => openAccount(T2, a));
});

test("a changed value, a wrong key and bad input are refused", () => {
  process.env.OASWARD_ACCOUNT_KEY = KEY;
  const a = sealAccount(T1, "0123456789");
  const parts = a.split(".");
  const flipped = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}${parts[2].endsWith("AA") ? "BB" : "AA"}`;
  assert.throws(() => openAccount(T1, flipped));
  process.env.OASWARD_ACCOUNT_KEY = "22".repeat(32);
  assert.throws(() => openAccount(T1, a));
  assert.throws(() => sealAccount(T1, "12345"));
  process.env.OASWARD_ACCOUNT_KEY = "abcd";
  assert.throws(() => sealAccount(T1, "0123456789"));
  delete process.env.OASWARD_ACCOUNT_KEY;
});

test("old plain numbers still open and show their last four", () => {
  delete process.env.OASWARD_ACCOUNT_KEY;
  assert.equal(openAccount(T1, "0123456789"), "0123456789");
  assert.equal(last4("0123456789"), "6789");
});
