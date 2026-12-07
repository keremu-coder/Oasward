"use client";

import type { ReactNode } from "react";
import { moneyBoard, threatLevel, topThreats } from "@/lib/centre";
import { naira, nairaFull, type Ledger } from "@/lib/ledger";
import { pendingCount } from "./decide";

export type OwnerView = "home" | "decide" | "holds" | "more";

const PATHS: Record<string, string> = {
  home: "M4 11l8-7 8 7v9H4v-9zM10 20v-6h4v6",
  decide: "M5 12.5l4.5 4.5L19 7.5",
  bills: "M7 3h7l4 4v14H7V3zM14 3v4h4M10 12h5M10 16h5",
  more: "M5 12h.01M12 12h.01M19 12h.01",
};

function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The owner's bottom bar. Four places, always in reach of a thumb. */
export function Dock({ view, ledger, onGo }: { view: string; ledger: Ledger; onGo: (view: OwnerView) => void }) {
  const waiting = pendingCount(ledger);
  const items: { id: OwnerView; label: string; icon: keyof typeof PATHS; badge?: number }[] = [
    { id: "home", label: "Home", icon: "home" },
    { id: "decide", label: "Decide", icon: "decide", badge: waiting },
    { id: "holds", label: "Bills", icon: "bills" },
    { id: "more", label: "More", icon: "more" },
  ];
  const on = view === "decide" || view === "home" || view === "holds" ? view : "more";
  return (
    <nav className="dock" aria-label="Main">
      <span className="dock-title">Oasward</span>
      {items.map((item) => (
        <button key={item.id} type="button" aria-current={on === item.id ? "page" : undefined} onClick={() => onGo(item.id)}>
          <span className="dock-icon">
            <Icon name={item.icon} />
            {item.badge ? <b className="badge" aria-label={`${item.badge} waiting`}>{item.badge > 99 ? "99+" : item.badge}</b> : null}
          </span>
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

/** One number, one button. What needs the owner now, and what Oasward found. */
export function Home({
  ledger,
  company,
  onDecide,
  onFreeze,
}: {
  ledger: Ledger;
  company: string;
  onDecide: () => void;
  onFreeze: (on: boolean) => void;
}) {
  const waiting = pendingCount(ledger);
  const board = moneyBoard(ledger);
  const level = threatLevel(ledger);
  const threats = topThreats(ledger, 3);
  const more = Math.max(0, waiting - threats.length);
  const frozen = ledger.frozen;

  return (
    <section className="home" aria-label="Home">
      <div className={`home-hero ${frozen ? "frozen" : level.level}`}>
        <div className="home-top">
          <span className="home-label">{frozen ? "Lockdown" : "Waiting on you"}</span>
          <span className={`level ${level.level}`}>{level.title}</span>
        </div>
        {frozen ? (
          <>
            <p className="home-big small">Every payment is frozen</p>
            <p className="home-line">Nothing leaves until you lift it.</p>
            <button type="button" className="go" onClick={() => onFreeze(false)}>Lift the freeze</button>
          </>
        ) : waiting > 0 ? (
          <>
            <p className="home-big">{waiting}</p>
            <p className="home-line">
              {waiting === 1 ? "bill needs" : "bills need"} your answer. <strong>{nairaFull(board.held)}</strong> is held and has not moved.
            </p>
            <button type="button" className="go" onClick={onDecide}>Start deciding</button>
          </>
        ) : (
          <>
            <p className="home-big small">All clear</p>
            <p className="home-line">Every bill has an answer. Oasward keeps watching new ones.</p>
          </>
        )}
      </div>

      <div className="home-stats">
        <div><span>Held</span><b>{naira(board.held)}</b></div>
        <div><span>Refused</span><b>{naira(board.stopped)}</b></div>
        <div><span>At risk</span><b className={board.atRisk > 0 ? "alert" : ""}>{naira(board.atRisk)}</b></div>
      </div>

      {threats.length ? (
        <>
          <h2 className="home-h">What Oasward found</h2>
          <ul className="found">
            {threats.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={onDecide}>
                  <i aria-hidden="true" />
                  <span><strong>{row.title}</strong><small>{row.detail}</small></span>
                  <em>{row.id}</em>
                </button>
              </li>
            ))}
            {more > 0 ? (
              <li>
                <button type="button" onClick={onDecide}>
                  <i className="gold" aria-hidden="true" />
                  <span><strong>{more} more {more === 1 ? "bill needs" : "bills need"} a look</strong></span>
                  <em>See all</em>
                </button>
              </li>
            ) : null}
          </ul>
        </>
      ) : null}

      {!frozen ? (
        <button type="button" className="quiet" onClick={() => onFreeze(true)}>
          Freeze every payment
        </button>
      ) : null}
      {company ? <p className="home-co">{company}</p> : null}
    </section>
  );
}

/** Everything else, one tap away. Each row says what it is for. */
export function MoreView({
  onOpen,
  children,
}: {
  onOpen: (view: "centre" | "departments" | "today" | "record" | "yard" | "offer") => void;
  children?: ReactNode;
}) {
  const rows: { id: "centre" | "departments" | "today" | "record" | "yard" | "offer"; title: string; line: string }[] = [
    { id: "centre", title: "Command centre", line: "Threats, suppliers, prices, insiders, alerts and the weekly picture." },
    { id: "departments", title: "Teams", line: "Open money by department." },
    { id: "today", title: "Today", line: "The one thing that needs this seat." },
    { id: "record", title: "Notes", line: "Check the record and what was decided." },
    { id: "yard", title: "Your company", line: "Names, seats and the bills you file." },
    { id: "offer", title: "Offer", line: "The plan and what it costs." },
  ];
  return (
    <section className="more" aria-label="More">
      <h2 className="home-h">More</h2>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" onClick={() => onOpen(row.id)}>
              <span><strong>{row.title}</strong><small>{row.line}</small></span>
              <em aria-hidden="true">›</em>
            </button>
          </li>
        ))}
      </ul>
      <h2 className="home-h">Buying, paying and control</h2>
      <ul>
        {[
          ["/procurement", "Buying and paying", "Orders, delivery, invoices, payments, stock, documents and every control step in order."],
          ["/projects", "Projects", "Budgets, what each project has spent, and who approved it."],
          ["/investigations", "Investigations", "Findings across records and the cases opened on them."],
          ["/payroll", "Workers and payroll", "Verified workers and monthly pay runs."],
          ["/held-payments", "Payments held for you", "Payments waiting for a decision."],
        ].map(([href, title, line]) => (
          <li key={href}>
            <a className="more-link" href={href}>
              <span><strong>{title}</strong><small>{line}</small></span>
              <em aria-hidden="true">›</em>
            </a>
          </li>
        ))}
      </ul>
      <h2 className="home-h">Site and yard work</h2>
      <ul>
        {[
          ["/morning", "Morning", "What is out today, what is waiting, what is nearest its budget."],
          ["/crews", "Casual labour", "Crew sheets for daily-paid workers."],
          ["/hires", "Hired equipment", "Cranes, trucks and generators on hire."],
        ].map(([href, title, line]) => (
          <li key={href}>
            <a className="more-link" href={href}>
              <span><strong>{title}</strong><small>{line}</small></span>
              <em aria-hidden="true">›</em>
            </a>
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
