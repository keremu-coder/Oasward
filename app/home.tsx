"use client";

import { FreezeControl } from "./freeze";
import { useCoreView } from "./coreview";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { activityFeed } from "@/lib/centre";
import type { Ledger } from "@/lib/ledger";
import { buildOwnerHome, FIGURE_SOURCE, type CoreView } from "@/lib/ownerhome";
import { pendingCount } from "./decide";
import Go from "./go";
import { dockSpace } from "@/lib/docklayout";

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
  const bar = useRef<HTMLElement>(null);
  // Publishes the bar's real footprint as --dock-space. Every bottom clearance (page end, sticky Decide buttons, update notice)
  // reads it, so content always ends above the bar whatever its height. Re-measured when the bar or the viewport changes size.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const rail = window.matchMedia("(min-width: 1000px)").matches;
      root.style.setProperty("--dock-space", `${dockSpace({ viewportHeight: window.innerHeight, dockTop: rect.top, rail })}px`);
    };
    measure();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watch?.observe(el);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      root.style.removeProperty("--dock-space");
    };
  }, []);
  return (
    <nav className="dock" aria-label="Main" ref={bar}>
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

const TONE_MARK: Record<string, string> = { critical: "▲", review: "●", ok: "✓", info: "i", neutral: "–" };
const TONE_WORD: Record<string, string> = { critical: "Critical", review: "Review", routine: "Routine" };


/** What is happening, where money could be lost, and what needs the owner's decision. Real figures only; every state says what it is. */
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
  const core = useCoreView(company);
  const [now] = useState(() => Date.now());
  const home = useMemo(() => buildOwnerHome(ledger, core, now), [ledger, core, now]);
  const bills = home.decisions.filter((d) => d.source === "bills");
  const records = home.decisions.filter((d) => d.source === "records");
  const activity = activityFeed(ledger).slice(0, 6);
  const p = home.protection;
  const pTone = p.state === "clear" ? "ok" : p.state === "attention" || p.state === "frozen" ? "critical" : "review";

  return (
    <section className="oh" aria-label="Home">
      <header className="oh-context">
        <div>
          <p className="oh-co">{company || "Your company"}</p>
          <p className="oh-meta">Owner view · whole company{home.asOf ? ` · records as of ${new Date(home.asOf).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}` : ""}</p>
        </div>
        <span className={`oh-level ${home.level}`}>{home.levelTitle}</span>
      </header>

      <div className={`oh-protect ${pTone}`} role="status">
        <span className="oh-mark" aria-hidden="true">{TONE_MARK[pTone]}</span>
        <div>
          <h2 className="oh-protect-head">{p.headline}</h2>
          <p className="oh-sub">{p.sentence}</p>
          <ul className="oh-checks">
            {p.checks.map((c) => (
              <li key={c.id} className={c.state}>
                <span aria-hidden="true">{c.state === "ok" ? "✓" : c.state === "attention" ? "▲" : "…"}</span>
                <span>{c.label}: <strong>{c.text}</strong></span>
                <span className="oh-sr">{c.state === "ok" ? "Checked, nothing open" : c.state === "attention" ? "Needs attention" : "Not checked"}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <ul className="oh-tiles" aria-label="Overview">
        {home.tiles.map((t) => (
          <li key={t.id} className={`oh-tile ${t.tone} ${t.state}`}>
            <span className="oh-tile-label">{t.label}</span>
            <b className="oh-fig">{t.value}</b>
            <span className="oh-badge"><span aria-hidden="true">{TONE_MARK[t.tone]}</span> {t.word}</span>
            {t.note ? <span className="oh-note">{t.note}</span> : null}
          </li>
        ))}
      </ul>
      <p className="oh-note oh-source">{FIGURE_SOURCE}</p>

      {bills.length > 0 ? (
        <div className={`oh-waiting ${bills[0].severity}`}>
          <div>
            <span className={`oh-sev ${bills[0].severity}`}><span aria-hidden="true">{bills[0].severity === "critical" ? "▲" : "●"}</span> {bills.length} {bills.length === 1 ? "bill needs" : "bills need"} your answer</span>
            <p className="oh-why">Most urgent: {bills[0].title}{bills[0].amount ? ` · ${bills[0].amount}` : ""}</p>
          </div>
          <button type="button" className="oh-btn primary" onClick={onDecide}>Decide</button>
        </div>
      ) : null}

      <div className="oh-cols">
        <div className="oh-col">
          <h2 className="oh-h">Waiting in your records</h2>
          {core.state === "loading" ? <p className="oh-empty">Loading from the records…</p>
            : core.state === "unavailable" ? <p className="oh-empty warn">The records could not be loaded. They are not shown as empty. Try again shortly.</p>
            : core.state === "not_configured" ? <p className="oh-empty">The records view is not set up for this company. Bills are in the Decide and Bills tabs.</p>
            : records.length === 0 ? <p className="oh-empty">No payroll, order, project, hire or crew decisions are waiting.</p>
            : (
              <ul className="oh-decisions">
                {records.map((d) => (
                  <li key={d.id} className={`oh-decision ${d.severity}`}>
                    <span className={`oh-sev ${d.severity}`}><span aria-hidden="true">{d.severity === "critical" ? "▲" : "●"}</span> {TONE_WORD[d.severity]}</span>
                    <strong className="oh-decision-title">{d.title}</strong>
                    <p className="oh-why">{d.why}</p>
                    <dl className="oh-facts">
                      {d.waiting ? <div><dt>Waiting</dt><dd>{d.waiting}</dd></div> : null}
                      <div><dt>Authority</dt><dd>{d.authority}</dd></div>
                    </dl>
                    <Go className="oh-btn" href={d.href ?? "#"}>Open the record</Go>
                  </li>
                ))}
              </ul>
            )}

          <h2 className="oh-h">Findings to check</h2>
          {core.state === "loading" ? <p className="oh-empty">Loading findings from the records…</p>
            : core.state === "unavailable" ? <p className="oh-empty warn">Findings could not be loaded. They are not shown as zero. Try again shortly.</p>
            : core.state === "not_configured" ? <p className="oh-empty">The records view is not set up for this company, so only the bills are checked.</p>
            : home.findings.length === 0 ? <p className="oh-empty">No stock, fuel, invoice or payment exceptions are open.</p>
            : (
              <ul className="oh-findings">
                {home.findings.slice(0, 6).map((f) => (
                  <li key={f.id}>
                    <Go href={f.href}>
                      <span className={`oh-sev ${f.severity}`}><span aria-hidden="true">{f.severity === "critical" ? "▲" : "●"}</span> {TONE_WORD[f.severity]}</span>
                      <strong>{f.title}</strong>
                      <small>{f.module}{f.amount ? ` · ${f.amount}` : ""}{f.detail ? ` · ${f.detail}` : ""}</small>
                    </Go>
                  </li>
                ))}
              </ul>
            )}
        </div>

        <div className="oh-col">
          <h2 className="oh-h">Recent activity</h2>
          {activity.length === 0 ? <p className="oh-empty">No activity yet.</p> : (
            <ol className="oh-timeline">
              {activity.map((a) => (
                <li key={a.id} className={a.tone}>
                  <span className="oh-t-text">{a.text}</span>
                  <small>{a.actor} · {a.at}</small>
                </li>
              ))}
            </ol>
          )}
          <p className="oh-note">Activity is a record. It cannot be edited or removed here.</p>
        </div>
      </div>

      <FreezeControl frozen={home.frozen} company={company} onFreeze={onFreeze} />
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
            <Go className="more-link" href={href}>
              <span><strong>{title}</strong><small>{line}</small></span>
              <em aria-hidden="true">›</em>
            </Go>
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
            <Go className="more-link" href={href}>
              <span><strong>{title}</strong><small>{line}</small></span>
              <em aria-hidden="true">›</em>
            </Go>
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
