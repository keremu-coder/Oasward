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
  message,
  onRelease,
  onRefuse,
  onDone,
}: {
  ledger: Ledger;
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
        <div className="decide-done">
          <span aria-hidden="true">✓</span>
          <h2>Nothing is waiting on you</h2>
          <p>Every bill has an answer. Oasward is still watching new ones as they arrive.</p>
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
      <div className="decide-top">
        <button type="button" className="decide-back" onClick={onDone}>‹ Home</button>
      </div>
      {message ? <p className="decide-msg" role="status">{message}</p> : null}
      <div className="decide-count">
        <span>{total === 1 ? "Last bill" : `${total} bills waiting`}</span>
        
      </div>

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
