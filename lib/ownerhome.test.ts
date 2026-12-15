import assert from "node:assert/strict";
import { test } from "node:test";
import { listedPayments, initialLedger, type Ledger } from "./ledger";
import { buildOwnerHome, daysSince, type CoreView } from "./ownerhome";
import type { Morning } from "./morning.server";

const NOW = Date.parse("2026-12-14T09:00:00Z");
const morning = (over: Partial<Morning> = {}): Morning => ({ asOf: "2026-12-14T08:00:00Z", outTodayMinor: 0, outTodayCount: 0, foreignOutToday: 0, approvedNotSentMinor: 0, approvedNotSentCount: 0, waiting: [], red: [], findings: { high: 0, medium: 0, low: 0 }, projects: [], ...over });
const everyAnswered = (): Ledger => { const l = initialLedger(); const released: Ledger["released"] = {}; for (const p of listedPayments()) released[p.id] = { at: "2026-12-01", by: "chairman", override: false, reason: "paid" }; return { ...l, released }; };

test("days since is a whole number of days, and null for text that is not a date", () => {
  assert.equal(daysSince("2026-12-11", NOW), 3);
  assert.equal(daysSince("not a date", NOW), null);
});

test("figures come from the ledger and zero is a meaningful zero, not a missing value", () => {
  const home = buildOwnerHome(everyAnswered(), { state: "not_configured" }, NOW);
  const t = Object.fromEntries(home.tiles.map((x) => [x.id, x]));
  assert.equal(t.waiting.value, "0"); assert.equal(t.waiting.state, "zero"); assert.equal(t.waiting.word, "None");
  assert.equal(t.held.value, "₦0");
  const busy = buildOwnerHome(initialLedger(), { state: "not_configured" }, NOW);
  assert.equal(Number(busy.tiles.find((x) => x.id === "waiting")!.value), busy.decisions.filter((d) => d.source === "bills").length);
});

test("a records view that is loading, failed or not set up is never shown as zero", () => {
  for (const [state, value] of [["loading", "Loading"], ["unavailable", "Unavailable"], ["not_configured", "Not set up"]] as const) {
    const f = buildOwnerHome(everyAnswered(), { state } as CoreView, NOW).tiles.find((x) => x.id === "findings")!;
    assert.equal(f.value, value); assert.notEqual(f.state, "zero");
  }
});

test("All clear only when every check has run and found nothing", () => {
  assert.equal(buildOwnerHome(everyAnswered(), { state: "ok", morning: morning() }, NOW).protection.state, "clear");
  assert.equal(buildOwnerHome(everyAnswered(), { state: "not_configured" }, NOW).protection.state, "clear");
  assert.equal(buildOwnerHome(everyAnswered(), { state: "unavailable" }, NOW).protection.state, "incomplete");
  assert.equal(buildOwnerHome(everyAnswered(), { state: "unavailable" }, NOW).protection.headline, "Some checks have not completed");
  assert.equal(buildOwnerHome(everyAnswered(), { state: "loading" }, NOW).protection.state, "checking");
  assert.equal(buildOwnerHome(initialLedger(), { state: "ok", morning: morning() }, NOW).protection.state, "attention");
  assert.equal(buildOwnerHome(everyAnswered(), { state: "ok", morning: morning({ findings: { high: 1, medium: 0, low: 0 } }) }, NOW).protection.state, "attention");
});

test("a freeze overrides the status and is named", () => {
  const home = buildOwnerHome({ ...everyAnswered(), frozen: true }, { state: "ok", morning: morning() }, NOW);
  assert.equal(home.frozen, true); assert.equal(home.protection.state, "frozen");
});

test("decisions are ordered critical first, and a held payment in records is critical", () => {
  const m = morning({ waiting: [{ kind: "payroll_runs", label: "Payroll runs to decide", href: "/payroll", count: 1, oldestDays: 2 }, { kind: "payments_on_hold", label: "Payments on hold for your review", href: "/held-payments", count: 2, oldestDays: 5 }] });
  const home = buildOwnerHome(everyAnswered(), { state: "ok", morning: m }, NOW);
  assert.equal(home.decisions[0].severity, "critical");
  assert.equal(home.decisions[0].href, "/held-payments");
  assert.equal(home.decisions[0].waiting, "Oldest 5 days");
  assert.equal(home.tiles.find((x) => x.id === "findings")!.state, "zero");
});

test("findings from records keep neutral wording, amounts in naira, and the module", () => {
  const m = morning({ red: [{ domain: "stock", detail: "Count differs from the book by -4 on item Rebar", amountMinor: 0, who: "A. Eze", at: "2026-12-13T10:00:00Z", href: "/stock" }, { domain: "payment", detail: "Payment held: bank account recently changed", amountMinor: 480000000, who: "", at: "2026-12-14T07:00:00Z", href: "/held-payments" }] });
  const home = buildOwnerHome(everyAnswered(), { state: "ok", morning: m }, NOW);
  assert.equal(home.findings[0].module, "Inventory"); assert.equal(home.findings[0].amount, null);
  assert.equal(home.findings[1].amount, "₦4,800,000"); assert.equal(home.findings[1].severity, "critical");
  assert.ok(!/steal|thief|fraud/i.test(JSON.stringify(home.findings)));
});

test("a bill decision names the vendor, amount, who asked, authority and waiting time", () => {
  const home = buildOwnerHome(initialLedger(), { state: "not_configured" }, NOW);
  const d = home.decisions.find((x) => x.source === "bills")!;
  assert.ok(d.amount!.startsWith("₦")); assert.ok(d.who.length > 0); assert.ok(["Owner", "Chairman"].includes(d.authority)); assert.ok(d.title.includes(":"));
});
