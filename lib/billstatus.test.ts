import assert from "node:assert/strict";
import { test } from "node:test";
import { billCounts, billLine } from "./billstatus";
import { initialLedger, listedPayments, type Ledger } from "./ledger";

const first = () => listedPayments()[0];
const dec = { at: "2026-12-01", by: "chairman" as const, override: false, reason: "ok" };

test("a released bill in a live company is not shown as paid until the bank confirms it", () => {
  const p = first();
  const l: Ledger = { ...initialLedger(), released: { [p.id]: dec } };
  assert.equal(billLine(p, l, true).label, "Released, not confirmed paid");
  assert.equal(billLine(p, { ...l, paid: { [p.id]: "2026-12-02" } }, true).label, "Paid, confirmed");
  assert.equal(billLine(p, l, false).label, "Released (practice)");
});

test("bills that still need an answer say they are not approved", () => {
  const l = initialLedger();
  for (const p of listedPayments()) {
    const line = billLine(p, l, true);
    if (["Hard stop", "Needs proof", "Needs the owner", "Needs chairman"].includes(line.label)) assert.ok(line.note.startsWith("Not approved"), line.label);
  }
});

test("a refused bill says nothing was sent, and every line has a mark and a label", () => {
  const p = first();
  const l: Ledger = { ...initialLedger(), rejected: { [p.id]: dec } };
  assert.equal(billLine(p, l, true).label, "Refused");
  assert.match(billLine(p, l, true).note, /Nothing was sent/);
  for (const q of listedPayments()) { const x = billLine(q, l, true); assert.ok(x.label.length > 2 && x.mark.length > 0); }
});

test("counts add up to every listed bill in a live company", () => {
  const l = initialLedger();
  const c = billCounts(l, true);
  assert.equal(c.hard + c.proof + c.owner + c.ready + c.releasedUnconfirmed + c.paid + c.refused, listedPayments().length);
});
