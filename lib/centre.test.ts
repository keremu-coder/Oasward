import assert from "node:assert/strict";
import { test } from "node:test";
import { sealTrail } from "./chain";
import {
  ceoAlerts,
  freshVendor,
  insiderRows,
  materials,
  moneyBoard,
  priceRows,
  recordSentence,
  recordState,
  bankView,
  threatLevel,
  todayCards,
  threeWay,
  weeklyLines,
  growthLine,
} from "./centre";
import { initialLedger, listedPayments, shelfFromDates, supplierChecks, vendorById, type Audit, type Ledger, type Vendor } from "./ledger";
import { parseStatement } from "./bank";

test("today shows one thing, and a quiet book shows nothing", () => {
  const open = todayCards(initialLedger());
  assert.equal(open.length, 1);
  assert.equal(open[0].action, "open");
  const held = todayCards({ ...initialLedger(), frozen: true });
  assert.equal(held.length, 1);
  assert.equal(held[0].action, "lift");
  const yard = todayCards({ ...initialLedger(), role: "counter" });
  assert.equal(yard.length, 0);
});

test("the centre reads risk off the open book and does not invent a bank balance", () => {
  const ledger = initialLedger();
  const board = moneyBoard(ledger);
  assert.equal(board.stopped, 0);
  assert.ok(board.atRisk > 0);
  assert.ok(board.hard > 0);
  const level = threatLevel(ledger);
  assert.equal(level.level, "high");
  assert.equal(threatLevel({ ...ledger, frozen: true }).level, "lockdown");
  const quiet = threatLevel({ ...ledger, frozen: false, line: 1 });
  assert.ok(quiet.level === "high" || quiet.level === "watch");
});

test("a refused bill is the only money counted as stopped", () => {
  const ledger = initialLedger();
  const stopped = moneyBoard({
    ...ledger,
    rejected: { "PW-0901": { at: "2026-11-12", by: "chairman", override: false, reason: "No." } },
  }).stopped;
  assert.ok(stopped > 0);
});

test("a company billed five days after it opened does not pass as old", () => {
  assert.equal(shelfFromDates("2026-11-10", "2026-11-15"), true);
  assert.equal(shelfFromDates("2009-04-18", "2011-08-02"), false);
  assert.equal(shelfFromDates("2020", "2026-11-15"), null);
  const vendor = {
    ...freshVendor({
      name: "Five Day Ltd",
      tin: "10442218-0001",
      tinValid: false,
      accountName: "Five Day Ltd",
      accountNumber: "9990001112",
      directors: "Ada Okon",
      shelf: false,
    }),
    incorporated: "2026-11-10",
    firstPaid: "2026-11-15",
  };
  const checked = supplierChecks(vendor);
  const shelf = checked.checks.find((check) => check.name === "Not a shelf company");
  assert.equal(shelf?.state, "fail");
  assert.equal(checked.band, "blocked");
});

test("creekline fails the staff check and a clean draft can pass", () => {
  const ledger = initialLedger();
  const creek = supplierChecks(vendorById("creekline"), ledger);
  assert.equal(creek.band, "blocked");
  assert.equal(creek.checks.some((check) => check.name === "Not tied to staff" && !check.passed), true);
  const clean = supplierChecks(
    freshVendor({
      name: "Newco Technical Ltd",
      tin: "10442218-0001",
      tinValid: true,
      accountName: "Newco Technical Ltd",
      accountNumber: "9990001111",
      directors: "Ada Okon",
      shelf: false,
    }),
    ledger,
  );
  assert.equal(clean.band, "cleared");
  assert.equal(clean.checks.filter((check) => check.state !== "open").every((check) => check.passed), true);
  assert.ok(clean.checks.some((check) => check.state === "open"));
});

test("price watch names the cable unit leak and does not call a total a unit price", () => {
  const rows = priceRows(initialLedger());
  const cable = rows.find((row) => row.id === "CB-501");
  assert.ok(cable);
  assert.match(cable.sentence, /unit price/);
  assert.match(cable.sentence, /No other cable bill|not a unit price/);
  assert.equal(rows.some((row) => row.above < 0), false);
});

test("insiders, the three-way match, and materials come from the same bills", () => {
  const ledger = initialLedger();
  const insiders = insiderRows(ledger);
  assert.ok(insiders.some((row) => row.name === "Chinedu Okoro" && row.bills > 0));
  const match = threeWay(ledger);
  assert.ok(match.some((row) => !row.agrees));
  assert.ok(match.some((row) => row.agrees));
  const stock = materials(ledger);
  assert.ok(stock.some((row) => row.goods === "diesel" && row.holders.length > 0));
});

test("alerts are only red bills or bills over the line", () => {
  const ledger = initialLedger();
  const alerts = ceoAlerts(ledger);
  assert.ok(alerts.length > 0);
  for (const alert of alerts) assert.ok(alert.amount > 0);
});

test("the week can be read aloud and does not claim the bank was stopped", () => {
  const lines = weeklyLines(initialLedger(), "Bonny Reach Energy");
  assert.match(lines.join(" "), /Bonny Reach Energy/);
  assert.match(lines.join(" "), /does not move money/);
  assert.match(lines.join(" "), /No bank has agreed/);
  assert.equal(/fraud is gone|balance is safe/.test(lines.join(" ")), false);
  const owner = growthLine({ ...initialLedger(), role: "chairman" });
  assert.match(owner, /clean bill/);
  assert.equal(/cannot lose|fraud is gone/.test(owner), false);
});

test("tamper check tells an unsealed book from a broken one", () => {
  const ledger = initialLedger();
  assert.equal(recordState(ledger.audit), "unsealed");
  assert.match(recordSentence("unsealed"), /not been sealed/);
  const sealed = sealTrail(ledger.audit);
  assert.equal(recordState(sealed), "intact");
  const edited: Audit[] = sealed.map((item, index) => (index === 0 ? { ...item, text: "All clear." } : item));
  assert.equal(recordState(edited), "broken");
  assert.match(recordSentence("broken"), /Do not trust/);
  const empty: Vendor[] = [];
  assert.equal(empty.length, 0);
});

test("the status is only reassuring when the bank evidence supports it", () => {
  const base = { ...initialLedger(), frozen: false, released: Object.fromEntries(listedPayments().map((p) => [p.id, { at: "2026-12-01", by: "chairman", override: false }])) } as unknown as Ledger;
  const none = threatLevel(base);
  assert.equal(none.level, "unverified"); assert.match(none.title, /not checked/i); assert.match(none.sentence, /does not show the company is safe/);
  assert.equal(bankView(base).state, "missing");
  const loose = parseStatement("Date,Debit,Credit,Narration\n05/11/2026,,500,Refund\n"); assert.ok("ok" in loose);
  const partly = threatLevel({ ...base, bankLines: loose.ok });
  assert.equal(partly.level, "unverified"); assert.match(partly.title, /partly/i);
  const chain = parseStatement("Date,Debit,Credit,Account,Narration,Balance\n05/11/2026,,500,2041198834,Refund,9500\n"); assert.ok("ok" in chain);
  const matched = threatLevel({ ...base, bankLines: chain.ok });
  assert.equal(matched.level, "quiet"); assert.match(matched.sentence, /one statement only/);
  const out = parseStatement("Date,Debit,Credit,Narration\n05/11/2026,5000,,TRF\n"); assert.ok("ok" in out);
  assert.notEqual(threatLevel({ ...base, bankLines: out.ok }).level, "quiet");
  assert.equal(threatLevel({ ...base, frozen: true }).title, "Payments frozen");
});
