// What Home says about the payment freeze must never claim more than the server can enforce.
import assert from "node:assert/strict";
import { test } from "node:test";
import { listedPayments, initialLedger, type Ledger } from "./ledger";
import { buildOwnerHome, freezeWords, type FreezeView } from "./ownerhome";
import { sayWhy as payablesWhy } from "./payables.server";
import { sayWhy as payrollWhy } from "./payroll.server";
import { sayWhy as crewsWhy } from "./crews.server";
import { sayWhy as hiresWhy } from "./hires.server";

const NOW = Date.parse("2026-12-14T09:00:00Z");
const everyAnswered = (): Ledger => { const l = initialLedger(); const released: Ledger["released"] = {}; for (const p of listedPayments()) released[p.id] = { at: "2026-12-01", by: "chairman", override: false, reason: "paid" }; return { ...l, released }; };
const home = (frozen: boolean, freeze: FreezeView) => buildOwnerHome({ ...everyAnswered(), frozen }, { state: "not_configured" }, NOW, freeze);
const CLAIM = /Oasward will not release a payment/;

test("the bill-book flag alone is never described as a freeze of every payment (ATTACK: it used to say 'Oasward will not release a payment')", () => {
  for (const freeze of [null, { status: "on", coverage: "bill_book_only" }, { status: "unknown", coverage: "unknown" }] as FreezeView[]) {
    const p = home(true, freeze).protection;
    assert.equal(p.state, "frozen");
    assert.doesNotMatch(p.sentence, CLAIM, `no blanket promise when coverage is ${JSON.stringify(freeze)}`);
    assert.match(p.headline, /bill book/);
  }
  const only = home(true, { status: "on", coverage: "bill_book_only" }).protection;
  assert.match(only.headline, /bill book only/);
  assert.match(only.sentence, /NOT stopped/);
});

test("when the database freeze confirms it, Home says payments are frozen and says where", () => {
  const p = home(true, { status: "on", coverage: "database" }).protection;
  assert.equal(p.headline, "Payments are frozen");
  assert.match(p.sentence, /Oasward will not release a payment, in the bill book or in the company records/);
  assert.match(p.sentence, /outside Oasward are not affected/);
});

test("a database freeze with the bill book off is a mismatch, never 'All clear' (the old Home ignored the database freeze entirely)", () => {
  const p = home(false, { status: "mismatch", coverage: "database" }).protection;
  assert.equal(p.state, "frozen");
  assert.match(p.headline, /does not match/);
  assert.notEqual(p.headline, "All clear");
  // and the same when the bill book is on and the database is off
  assert.match(home(true, { status: "mismatch", coverage: "database" }).protection.headline, /does not match/);
});

test("an unknown freeze answer is shown as a check that did not run, never as clear", () => {
  const p = home(false, { status: "unknown", coverage: "unknown" }).protection;
  assert.notEqual(p.state, "clear");
  assert.ok(p.checks.some((c) => c.id === "freeze" && c.state === "not_run"));
});

test("nothing frozen anywhere changes nothing: same result as before the freeze view existed, and never 'frozen'", () => {
  const before = buildOwnerHome(everyAnswered(), { state: "not_configured" }, NOW).protection;
  for (const freeze of [null, { status: "off", coverage: "database" }, { status: "off", coverage: "bill_book_only" }] as FreezeView[]) {
    const p = home(false, freeze).protection;
    assert.notEqual(p.state, "frozen");
    assert.deepEqual({ state: p.state, headline: p.headline, sentence: p.sentence }, { state: before.state, headline: before.headline, sentence: before.sentence });
  }
  assert.equal(freezeWords(false, null), null);
  assert.equal(freezeWords(false, { status: "off", coverage: "database" }), null);
});

test("every money step says plainly that payments are frozen, instead of 'That did not work'", () => {
  const frozen = Object.assign(new Error("payment_frozen: the owner has frozen payments for this company, so this payment cannot go ahead until the owner lifts the freeze"), {});
  for (const say of [payablesWhy, payrollWhy, crewsWhy, hiresWhy]) {
    const words = say(frozen);
    assert.match(words, /Payments are frozen/);
    assert.match(words, /Nothing was changed/);
  }
  assert.match(payablesWhy(new Error("payment_freeze_requires_read_committed: x")), /Nothing was changed/);
});
