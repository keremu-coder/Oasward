"use client";

import { FreezeControl } from "./freeze";
import { useCoreView, useFreezeView } from "./coreview";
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

/** A greeting from the device's own clock. Home only renders after the book has loaded in the browser, so there is nothing to mismatch. */
export function greeting(at: number): string {
  const hour = new Date(at).getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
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
  const freeze = useFreezeView(company, Boolean(ledger.frozen));
  const [now] = useState(() => Date.now());
  const home = useMemo(() => buildOwnerHome(ledger, core, now, freeze), [ledger, core, now, freeze]);
  const bills = home.decisions.filter((d) => d.source === "bills");
  const records = home.decisions.filter((d) => d.source === "records");
  const activity = activityFeed(ledger).slice(0, 6);
  const p = home.protection;
  const pTone = p.state === "clear" ? "ok" : p.state === "attention" || p.state === "frozen" ? "critical" : "review";

  return (
    <section className="oh" aria-label="Home">
      <header className="oh-context">
        <div>
          <h2 className="oh-co">{greeting(now)}</h2>
          <p className="oh-meta">{company || "Your company"} · Owner view{home.asOf ? ` · records as of ${new Date(home.asOf).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}` : ""}</p>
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
type MoreIcon = "pulse" | "people" | "sun" | "note" | "building" | "tag" | "cart" | "folder" | "search" | "wallet" | "pause" | "sunrise" | "hardhat" | "truck";

/** Small line icons for the More list. Decorative: every row has a text label. */
function Glyph({ name }: { name: MoreIcon }) {
  const d: Record<MoreIcon, string> = {
    pulse: "M3 12h4l2-6 4 12 2-6h6",
    people: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-6 9a6 6 0 0 1 12 0M17 11a3 3 0 0 0 0-6M21 20a6 6 0 0 0-4-5.6",
    sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
    note: "M6 3h9l3 3v15H6zM9 9h6M9 13h6M9 17h4",
    building: "M4 21V5l8-2v18M12 8h8v13M8 8v.01M8 12v.01M8 16v.01M16 12v.01M16 16v.01M2 21h20",
    tag: "M3 12V4h8l10 10-8 8L3 12ZM7.5 7.5v.01",
    cart: "M3 4h2l2.4 11h10.2L20 8H6.2M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z",
    folder: "M3 6h6l2 2h10v11H3z",
    search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM21 21l-5-5",
    wallet: "M3 7h16v12H3zM3 7l12-3v3M16 13h.01",
    pause: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM10 9v6M14 9v6",
    sunrise: "M3 18h18M7 18a5 5 0 0 1 10 0M12 4v5M9 7l3-3 3 3M4.5 12.5l1.5 1M19.5 12.5l-1.5 1",
    hardhat: "M3 17h18v2H3zM5 17v-3a7 7 0 0 1 14 0v3M10 7V5h4v2",
    truck: "M2 6h12v10H2zM14 10h4l3 3v3h-7M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm11 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  };
  return (
    <svg className="more-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={d[name]} />
    </svg>
  );
}

type DeskPlace = "centre" | "departments" | "today" | "record" | "yard" | "offer";

/** Every destination the owner had before, in three short grouped lists: one line each, an icon, a short label. */
export function MoreView({
  onOpen,
  children,
}: {
  onOpen: (view: DeskPlace) => void;
  children?: ReactNode;
}) {
  const company: { id: DeskPlace; icon: MoreIcon; title: string; line: string }[] = [
    { id: "centre", icon: "pulse", title: "Command centre", line: "Alerts, suppliers and the weekly picture" },
    { id: "today", icon: "sun", title: "Today", line: "What needs you now" },
    { id: "departments", icon: "people", title: "Teams", line: "Open money by department" },
    { id: "record", icon: "note", title: "Notes", line: "The record and what was decided" },
    { id: "yard", icon: "building", title: "Your company", line: "Names, seats and bills you file" },
    { id: "offer", icon: "tag", title: "Offer", line: "Your plan and what it costs" },
  ];
  const money: [string, MoreIcon, string, string][] = [
    ["/held-payments", "pause", "Payments held for you", "Waiting for your decision"],
    ["/procurement", "cart", "Buying and paying", "Order to payment, step by step"],
    ["/projects", "folder", "Projects", "Budgets and what was spent"],
    ["/payroll", "wallet", "Workers and payroll", "Verified workers and pay runs"],
    ["/investigations", "search", "Investigations", "Findings and open cases"],
  ];
  const site: [string, MoreIcon, string, string][] = [
    ["/morning", "sunrise", "Morning", "What is out and nearest budget"],
    ["/crews", "hardhat", "Casual labour", "Daily crew sheets"],
    ["/hires", "truck", "Hired equipment", "Cranes, trucks and generators"],
  ];
  const row = (icon: MoreIcon, title: string, line: string) => (
    <>
      <Glyph name={icon} />
      <span><strong>{title}</strong><small>{line}</small></span>
      <em aria-hidden="true">›</em>
    </>
  );
  return (
    <section className="more more-v2" aria-labelledby="more-title">
      <header className="page-head">
        <h2 id="more-title">More</h2>
        <p>Company tools, records and site work.</p>
      </header>
      <h3 className="more-group">Company</h3>
      <ul>
        {company.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)}>{row(r.icon, r.title, r.line)}</button>
          </li>
        ))}
      </ul>
      <h3 className="more-group">Money and control</h3>
      <ul>
        {money.map(([href, icon, title, line]) => (
          <li key={href}>
            <Go className="more-link" href={href}>{row(icon, title, line)}</Go>
          </li>
        ))}
      </ul>
      <h3 className="more-group">Site and yard</h3>
      <ul>
        {site.map(([href, icon, title, line]) => (
          <li key={href}>
            <Go className="more-link" href={href}>{row(icon, title, line)}</Go>
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
