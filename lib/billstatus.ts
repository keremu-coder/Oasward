// How a bill is described on the Bills tab. A bill that is released but not yet confirmed paid must not look paid,
// a bill waiting for proof or the owner must not look approved, and a refused bill must look refused. Words first, colour second.
import { listedPayments, statusOf, type Ledger, type Payment } from "./ledger";

export type BillTone = "critical" | "review" | "ok" | "info" | "neutral";
export type BillLine = { label: string; tone: BillTone; mark: string; note: string };

const MARK: Record<BillTone, string> = { critical: "▲", review: "●", ok: "✓", info: "i", neutral: "–" };

export function billLine(p: Payment, ledger: Ledger, live: boolean): BillLine {
  const s = statusOf(p, ledger);
  const make = (label: string, tone: BillTone, note: string): BillLine => ({ label, tone, mark: MARK[tone], note });
  if (s === "hard") return make("Hard stop", "critical", "Not approved. A serious question is open.");
  if (s === "needs-proof") return make("Needs proof", "review", "Not approved. Proof of delivery is missing.");
  if (s === "needs-owner") return make("Needs the owner", "review", "Not approved. Only the owner can answer.");
  if (s === "needs-chairman") return make("Needs chairman", "review", "Not approved. Only the chairman can answer.");
  if (s === "ready") return make("Ready for second key", "info", "Not approved yet. A second person must release it.");
  if (s === "rejected") return make("Refused", "neutral", "Refused. Nothing was sent.");
  if (!live) return make("Released (practice)", "neutral", "Practice bill. Nothing is sent.");
  return ledger.paid?.[p.id]
    ? make("Paid, confirmed", "ok", "Confirmed against the bank statement.")
    : make("Released, not confirmed paid", "review", "Approved. Not yet confirmed as sent. Oasward does not move money itself.");
}

export type BillCounts = { hard: number; proof: number; owner: number; ready: number; releasedUnconfirmed: number; paid: number; refused: number };

export function billCounts(ledger: Ledger, live: boolean): BillCounts {
  const c: BillCounts = { hard: 0, proof: 0, owner: 0, ready: 0, releasedUnconfirmed: 0, paid: 0, refused: 0 };
  for (const p of listedPayments()) {
    const s = statusOf(p, ledger);
    if (s === "hard") c.hard++;
    else if (s === "needs-proof") c.proof++;
    else if (s === "needs-owner" || s === "needs-chairman") c.owner++;
    else if (s === "ready") c.ready++;
    else if (s === "rejected") c.refused++;
    else if (live && ledger.paid?.[p.id]) c.paid++;
    else if (live) c.releasedUnconfirmed++;
  }
  return c;
}
