"use client";

import { useMemo, useState } from "react";
import {
  chainFor,
  flagsFor,
  listedPayments,
  nairaFull,
  plainLine,
  releaseBlock,
  statusOf,
  vendorById,
  type Ledger,
  type LinkState,
  type Payment,
} from "@/lib/ledger";
import { billDecision } from "@/lib/ownerhome";
import { useCoreView } from "./coreview";
import Go from "./go";

/** Decide holds bills from the bill book. Payments and other decisions in the company records are a different list.
 *  This line says so, with the live count, so the owner is never told "nothing is waiting" while records hold something. */
function RecordsNote({ company }: { company: string }) {
  const core = useCoreView(company);
  if (core.state === "not_configured") return null;
  if (core.state === "loading") return <p className="oh-note decide-records" role="status">Checking the company records…</p>;
  if (core.state === "unavailable") return <p className="oh-note decide-records" role="status">Company records could not be checked just now. Items waiting there are not shown here.</p>;
  const waiting = core.morning.waiting;
  const total = waiting.reduce((sum, w) => sum + w.count, 0);
  if (total === 0) return <p className="oh-note decide-records">Nothing is waiting for you in the company records either.</p>;
  const held = waiting.find((w) => w.kind === "payments_on_hold");
  return (
    <p className="oh-note decide-records" role="status">
      <strong>{total} {total === 1 ? "item is" : "items are"} waiting in the company records</strong>
      {held ? `, including ${held.count} held ${held.count === 1 ? "payment" : "payments"}` : ""}. They are not in this list.{" "}
      <Go href={held ? held.href : waiting[0].href}>{held ? "Open Payments held for you" : "Open the first one"}</Go>
    </p>
  );
}

const MARK: Record<LinkState, string> = { done: "✓", broken: "✕", paper: "!", waiting: "…" };

function queueFor(ledger: Ledger): Payment[] {
  const rank = { hard: 0, "needs-proof": 1, "needs-owner": 2, "needs-chairman": 2, ready: 3, released: 9, rejected: 9 } as const;
  return listedPayments()
    .filter((p) => !ledger.released[p.id] && !ledger.rejected[p.id])
    .sort((a, b) => rank[statusOf(a, ledger)] - rank[statusOf(b, ledger)] || b.amount - a.amount);
}

/** One bill at a time. The system says what it found and what it advises; the owner taps once. */
export function Decide({
  ledger,
  company = "",
  message,
  onRelease,
  onRefuse,
  onDone,
}: {
  ledger: Ledger;
  company?: string;
  message?: string | null;
  onRelease: (id: string, why: string) => void;
  onRefuse: (id: string, why: string) => void;
  onDone: () => void;
}) {
  const [later, setLater] = useState<string[]>([]);
  const [why, setWhy] = useState("");
  const [asking, setAsking] = useState<"" | "pay" | "refuse">("");
  const queue = useMemo(() => {
    const all = queueFor(ledger);
    return [...all.filter((p) => !later.includes(p.id)), ...all.filter((p) => later.includes(p.id))];
  }, [ledger, later]);
  const total = queue.length;
  const bill = queue[0];

  if (!bill) {
    return (
      <section className="decide clear">
        <header className="page-head">
          <h2>Decide</h2>
          <p>Nothing is waiting for your answer.</p>
        </header>
        <div className="decide-done">
          <span aria-hidden="true">✓</span>
          <h2>No bills are waiting for your answer</h2>
          <p>Every bill in the bill book has an answer. This does not mean the company has no risks. It does not cover bank activity or payments handled in the company records.</p>
          <RecordsNote company={company} />
          <button type="button" className="decide-go" onClick={onDone}>Back to home</button>
        </div>
      </section>
    );
  }

  const vendor = vendorById(bill.vendorId);
  const flags = flagsFor(bill, ledger);
  const hard = flags.some((f) => f.severity === "hard");
  const block = releaseBlock(bill, ledger);
  const chain = chainFor(bill, ledger).filter((l) => l.id !== "owner" && l.id !== "raise");
  const advice = hard ? "Refuse" : block ? "Hold" : "Pay";
  const facts = billDecision(bill, ledger, Date.now());
  const reasonNeeded = asking === "refuse" || (asking === "pay" && hard);

  function reset() {
    setWhy("");
    setAsking("");
  }
  function confirm() {
    if (!bill) return;
    if (asking === "refuse") onRefuse(bill.id, why);
    if (asking === "pay") onRelease(bill.id, why);
    reset();
  }

  return (
    <section className="decide">
      <header className="page-head">
        <h2>Decide</h2>
        <p>{total === 1 ? "Last bill waiting for your answer." : `${total} bills waiting for your answer.`}</p>
      </header>
      {message ? <p className="decide-msg" role="status">{message}</p> : null}
      <RecordsNote company={company} />

      <div className={`decide-card ${hard ? "hard" : block ? "hold" : "ok"}`}>
        <small>{bill.id} · {bill.site}</small>
        <h2>{nairaFull(bill.amount)}</h2>
        <p className="decide-who">{vendor.name}</p>
        <p className="decide-line">{plainLine(bill, ledger).replace(/\.{2,}/g, ".")}</p>
        <p className={`oh-sev ${facts.severity}`}><span aria-hidden="true">{facts.severity === "critical" ? "▲" : "●"}</span> {facts.severity === "critical" ? "Critical" : facts.severity === "review" ? "Review" : "Routine"}</p>
        <dl className="oh-facts">
          {facts.who ? <div><dt>Asked by</dt><dd>{facts.who}</dd></div> : null}
          <div><dt>Evidence</dt><dd>{facts.evidence}</dd></div>
          {facts.waiting ? <div><dt>Waiting</dt><dd>{facts.waiting}</dd></div> : null}
          <div><dt>Authority</dt><dd>{facts.authority}</dd></div>
        </dl>
        <div className="decide-advice">
          <span>Oasward advises</span>
          <strong>{advice}</strong>
        </div>
      </div>

      <ul className="decide-chain">
        {chain.map((link) => (
          <li key={link.id} className={link.state}>
            <b aria-hidden="true">{MARK[link.state]}</b>
            <div>
              <strong>{link.label}</strong>
              <span>{link.detail}</span>
            </div>
          </li>
        ))}
      </ul>

      {asking ? (
        <div className="decide-ask">
          <label htmlFor="why">{asking === "refuse" ? "Why are you refusing? (optional)" : "Why are you overriding the hard stop?"}</label>
          <input id="why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="A short reason" autoFocus />
          <div className="decide-row">
            <button type="button" className="decide-sec" onClick={reset}>Cancel</button>
            <button type="button" className={asking === "refuse" ? "decide-no" : "decide-yes"} disabled={reasonNeeded && asking === "pay" && why.trim().length < 5} onClick={confirm}>
              {asking === "refuse" ? "Confirm refuse" : "Confirm pay"}
            </button>
          </div>
        </div>
      ) : (
        <div className="decide-actions">
          {block ? <p className="decide-block">{block}</p> : null}
          <div className="decide-row three">
            <button type="button" className="decide-no" onClick={() => setAsking("refuse")}>Refuse</button>
            <button type="button" className="decide-sec" onClick={() => { setLater((l) => [...l, bill.id]); reset(); }} disabled={total < 2}>Later</button>
            <button type="button" className="decide-yes" disabled={Boolean(block)} onClick={() => (hard ? setAsking("pay") : onRelease(bill.id, ""))}>Pay</button>
          </div>
        </div>
      )}
    </section>
  );
}

export function pendingCount(ledger: Ledger): number {
  return queueFor(ledger).length;
}
