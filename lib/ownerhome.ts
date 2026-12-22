// What the owner Home screen shows, built from real data only. Pure functions: no fetching, no browser.
// Two sources, never added together: the ledger the owner already decides on (bills), and the records summary (`/api/core/morning`) when the company has one.
// Rules: a missing value is never shown as zero; "All clear" appears only when every check that applies has run and found nothing; findings are questions, not accusations.
import { bankView, moneyBoard, threatLevel } from "./centre";
import { flagsFor, listedPayments, naira, nairaFull, statusOf, vendorById, type Ledger, type Payment } from "./ledger";
import type { Morning } from "./morning.server";

export type CoreView =
  | { state: "loading" }
  | { state: "unavailable" }            // the request failed
  | { state: "not_configured" }         // this company has no records view (or this seat may not see it)
  | { state: "ok"; morning: Morning };

/** What the server says about the payment freeze (GET /api/freeze). null: not asked yet or the answer did not arrive. */
export type FreezeView = { status: "on" | "off" | "mismatch" | "unknown"; coverage: "database" | "bill_book_only" | "unknown" } | null;

export type Tone = "critical" | "review" | "ok" | "info" | "neutral";
export type TileState = "value" | "zero" | "loading" | "unavailable" | "not_configured";
export type Tile = { id: string; label: string; value: string; state: TileState; tone: Tone; word: string; note: string };

export type CheckState = "ok" | "attention" | "not_run";
export type Check = { id: string; label: string; state: CheckState; text: string };
export type ProtectionState = "frozen" | "attention" | "checking" | "incomplete" | "clear";
export type Protection = { state: ProtectionState; headline: string; sentence: string; checks: Check[] };

export type Decision = {
  id: string;
  severity: "critical" | "review" | "routine";
  title: string;
  why: string;
  amount: string | null;       // formatted, or null when not known
  who: string;
  where: string;
  evidence: string;
  waiting: string | null;
  authority: string;
  href: string | null;          // null: decided inside this screen's Decide view
  source: "bills" | "records";
};

export type Finding = { id: string; severity: "critical" | "review"; title: string; detail: string; amount: string | null; module: string; href: string };

export type OwnerHome = { frozen: boolean; level: string; levelTitle: string; tiles: Tile[]; protection: Protection; decisions: Decision[]; findings: Finding[]; asOf: string | null };

const MODULE: Record<string, string> = { payment: "Payments", invoice: "Accounts payable", stock: "Inventory", diesel: "Fuel" };

export function daysSince(iso: string, now: number): number | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now - t) / 86_400_000));
}
const waitText = (days: number | null) => (days === null ? null : days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`);
const minor = (m: number) => nairaFull(Math.round(m / 100));

export function billDecision(p: Payment, ledger: Ledger, now: number): Decision {
  const status = statusOf(p, ledger);
  const flags = flagsFor(p, ledger);
  const hard = flags.find((f) => f.severity === "hard");
  const first = hard ?? flags[0];
  const vendor = vendorById(p.vendorId).name;
  return {
    id: p.id,
    severity: status === "hard" ? "critical" : status === "ready" ? "routine" : "review",
    title: `${vendor}: ${p.purpose}`,
    why: first ? `${first.title}. ${first.detail}` : status === "needs-proof" ? "Proof of delivery is still missing." : status === "ready" ? "No question found. Waiting for your answer." : "Needs the owner's answer.",
    amount: nairaFull(p.amount),
    who: p.requestedBy,
    where: p.site,
    evidence: status === "needs-proof" ? "Proof still missing" : ledger.proofs[p.id] ? "Proof on file" : "No proof recorded",
    waiting: waitText(daysSince(p.date, now)),
    authority: status === "needs-chairman" ? "Chairman" : "Owner",
    href: null,
    source: "bills",
  };
}

const RANK = { critical: 0, review: 1, routine: 2 } as const;

export function buildOwnerHome(ledger: Ledger, core: CoreView, now: number, freeze: FreezeView = null): OwnerHome {
  const board = moneyBoard(ledger);
  const level = threatLevel(ledger);
  const open = listedPayments().filter((p) => !ledger.released[p.id] && !ledger.rejected[p.id]);
  const pending = open.length;
  const billRows = open.map((p) => billDecision(p, ledger, now));

  const m = core.state === "ok" ? core.morning : null;
  const coreCount = (kind: string) => m?.waiting.find((w) => w.kind === kind)?.count ?? 0;
  const holdsCount = coreCount("payments_on_hold");

  const recordRows: Decision[] = (m?.waiting ?? []).map((w) => ({
    id: `w-${w.kind}`,
    severity: w.kind === "payments_on_hold" ? "critical" : "review",
    title: `${w.label}: ${w.count}`,
    why: w.kind === "payments_on_hold" ? "A payment is held until you release or refuse it." : "Waiting for an owner or director decision.",
    amount: null,
    who: "",
    where: "",
    evidence: "Open the record to see it",
    waiting: w.oldestDays ? `Oldest ${waitText(w.oldestDays)}` : "Today",
    authority: "Owner or director",
    href: w.href,
    source: "records" as const,
  }));
  // within one severity, owner-only holds in the records come before bills
  const decisions = [...recordRows, ...billRows].sort((a, b) => RANK[a.severity] - RANK[b.severity]);

  const findings: Finding[] = (m?.red ?? []).map((r, i) => ({
    id: `r-${i}`,
    severity: r.domain === "payment" ? "critical" : "review",
    title: r.detail,
    detail: r.who ? `Raised by ${r.who}.` : "",
    amount: r.amountMinor > 0 ? minor(r.amountMinor) : null,
    module: MODULE[r.domain] ?? "Records",
    href: r.href,
  }));

  const tile = (id: string, label: string, n: number, text: string, tone: Tone, note: string): Tile => ({ id, label, value: text, state: n === 0 ? "zero" : "value", tone: n === 0 ? "neutral" : tone, word: n === 0 ? "None" : tone === "critical" ? "Action needed" : tone === "review" ? "Review" : "Info", note });
  const coreTile = (id: string, label: string, make: (mm: Morning) => Tile): Tile => {
    if (core.state === "ok") return make(core.morning);
    const state: TileState = core.state;
    return { id, label, value: core.state === "loading" ? "Loading" : core.state === "unavailable" ? "Unavailable" : "Not set up", state, tone: "neutral", word: core.state === "loading" ? "Loading" : core.state === "unavailable" ? "Failed to load" : "Not configured", note: core.state === "not_configured" ? "No records view for this company yet" : core.state === "unavailable" ? "Try again shortly" : "" };
  };

  const tiles: Tile[] = [
    tile("waiting", "Bills waiting for you", pending, String(pending), board.hard > 0 ? "critical" : "review", "From the bills you decide on"),
    tile("held", "Held, not sent", board.held, nairaFull(board.held), "review", "Open bills in the book, not yet released"),
    tile("refused", "Refused", board.stopped, nairaFull(board.stopped), "info", "Bills you refused. Nothing was sent. Not a bank reversal"),
    tile("risk", "At risk", board.atRisk, nairaFull(board.atRisk), "critical", "Hard stops, owner-only bills, and released bills not yet confirmed paid"),
    tile("hard", "Hard stops", board.hard, String(board.hard), "critical", "Bills with a serious question"),
    coreTile("findings", "Findings in records", (mm) => {
      const f = mm.findings;
      if (!f) return { id: "findings", label: "Findings in records", value: "Not shown", state: "not_configured", tone: "neutral", word: "No access", note: "This seat does not read findings" };
      const total = f.high + f.medium;
      return { id: "findings", label: "Findings in records", value: String(f.high), state: total === 0 ? "zero" : "value", tone: f.high > 0 ? "critical" : f.medium > 0 ? "review" : "neutral", word: f.high > 0 ? "Critical" : f.medium > 0 ? "Review" : "None", note: `${f.high} critical, ${f.medium} to review` };
    }),
  ];

  const checks: Check[] = [
    { id: "hard", label: "Bills with a serious question", state: board.hard > 0 ? "attention" : "ok", text: board.hard > 0 ? `${board.hard} need your answer` : "None found" },
    { id: "bills", label: "Bills waiting for your answer", state: pending > 0 ? "attention" : "ok", text: pending > 0 ? `${pending} waiting` : "Every bill has an answer" },
  ];
  const bank = bankView(ledger);
  checks.push(
    bank.state === "missing"
      ? { id: "bank", label: "Bank activity", state: "not_run", text: "No bank statement brought in. What left the bank is not verified." }
      : bank.state === "unproved"
        ? { id: "bank", label: "Bank activity", state: "not_run", text: "Statement brought in with no running balance. A left-out line would not show." }
        : bank.state === "gap"
          ? { id: "bank", label: "Bank activity", state: "attention", text: `${nairaFull(bank.unknown)} left, or may have left, and is not one released bill` }
          : { id: "bank", label: "Bank activity", state: "ok", text: "Matched on the statement you brought in. One statement only." },
  );
  if (core.state === "ok") {
    checks.push({ id: "holds", label: "Payments held in records", state: holdsCount > 0 ? "attention" : "ok", text: holdsCount > 0 ? `${holdsCount} held for review` : "None held" });
    const f = core.morning.findings;
    if (f) checks.push({ id: "findings", label: "Findings across records", state: f.high + f.medium > 0 ? "attention" : "ok", text: f.high + f.medium > 0 ? `${f.high} critical, ${f.medium} to review` : "None open" });
    checks.push({ id: "red", label: "Stock, fuel and invoice exceptions", state: core.morning.red.length > 0 ? "attention" : "ok", text: core.morning.red.length > 0 ? `${core.morning.red.length} to look at` : "None open" });
  } else if (core.state !== "not_configured") {
    checks.push({ id: "records", label: "Checks on company records", state: "not_run", text: core.state === "loading" ? "Still loading" : "Could not be completed" });
  }

  let protection: Protection;
  const frozenWords = freezeWords(Boolean(ledger.frozen), freeze);
  if (freeze?.status === "unknown") checks.push({ id: "freeze", label: "Payment freeze", state: "not_run", text: "Could not be checked" });
  const attention = checks.filter((c) => c.state === "attention").length;
  const notRun = checks.some((c) => c.state === "not_run");
  if (frozenWords) protection = { state: "frozen", headline: frozenWords.headline, sentence: frozenWords.sentence, checks };
  else if (attention > 0) protection = { state: "attention", headline: `${attention} ${attention === 1 ? "area needs" : "areas need"} your attention`, sentence: "These are questions for a person to check, not conclusions.", checks };
  else if (notRun) protection = { state: core.state === "loading" ? "checking" : "incomplete", headline: core.state === "loading" ? "Checking" : "Some checks have not completed", sentence: core.state === "loading" ? "The records are still loading." : "Not everything could be checked. Nothing found so far is not the same as safe.", checks };
  else protection = { state: "clear", headline: "All clear", sentence: "Every check shown here has run and found nothing open. Oasward only sees payments that go through it.", checks };

  return { frozen: Boolean(ledger.frozen), level: level.level, levelTitle: level.title, tiles, protection, decisions, findings, asOf: m?.asOf ?? null };
}

/**
 * What Home may say when payments are frozen. "Oasward will not release a payment" is claimed only when the database freeze confirms it.
 * The bill-book flag alone stops bills in the bill book and nothing else; Home says exactly that. Returns null when nothing is frozen anywhere.
 */
export function freezeWords(billBookFrozen: boolean, freeze: FreezeView): { headline: string; sentence: string } | null {
  const outside = "Payments made outside Oasward are not affected.";
  if (freeze?.status === "mismatch") return { headline: "The payment freeze does not match", sentence: `It is set in one place and not the other, so releases are blocked. Use the freeze control to freeze or lift everywhere. ${outside}` };
  if (freeze?.status === "on" && freeze.coverage === "database") return { headline: "Payments are frozen", sentence: `Oasward will not release a payment, in the bill book or in the company records, until you lift the freeze. ${outside}` };
  if (!billBookFrozen) return null;
  if (freeze?.coverage === "bill_book_only") return { headline: "Payments are frozen in the bill book only", sentence: `Bills in the bill book will not be released. Payments in the company records are NOT stopped, because the company-records freeze is not installed here. ${outside}` };
  return { headline: "Payments are frozen in the bill book", sentence: `Bills in the bill book will not be released. Whether payments in the company records are also stopped could not be confirmed. ${outside}` };
}

/** Said once under the figures: where they come from, what period, and what they are not. */
export const FIGURE_SOURCE =
  "Figures come from the bill book on this device: bills recorded here, all open bills, no date range. They are not confirmed by the bank, and they do not include payments made outside Oasward.";

export { naira };
