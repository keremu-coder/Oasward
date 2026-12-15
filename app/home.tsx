"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { activityFeed } from "@/lib/centre";
import type { Ledger } from "@/lib/ledger";
import type { Morning } from "@/lib/morning.server";
import { buildOwnerHome, type CoreView } from "@/lib/ownerhome";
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

const TONE_MARK: Record<string, string> = { critical: "▲", review: "●", ok: "✓", info: "i", neutral: "–" };
const TONE_WORD: Record<string, string> = { critical: "Critical", review: "Review", routine: "Routine" };

function useCoreView(company: string): CoreView {
  const [view, setView] = useState<{ company: string; core: CoreView }>({ company, core: { state: "loading" } });
  useEffect(() => {
    let live = true;
    fetch("/api/core/morning", { cache: "no-store" })
      .then(async (res) => {
        if (!live) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) return setView({ company, core: { state: "not_configured" } });
        if (!res.ok) return setView({ company, core: { state: "unavailable" } });
        const morning = (await res.json()) as Morning;
        setView({ company, core: { state: "ok", morning } });
      })
      .catch(() => { if (live) setView({ company, core: { state: "unavailable" } }); });
    return () => { live = false; };
  }, [company]);
  // never show another company's figures while this one loads
  return view.company === company ? view.core : { state: "loading" };
}

function FreezeControl({ frozen, company, onFreeze }: { frozen: boolean; company: string; onFreeze: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); back.current?.focus(); };
  }, [open]);
  useEffect(() => { setBusy(false); setOpen(false); }, [frozen]);
  const confirm = () => { if (busy) return; setBusy(true); onFreeze(!frozen); };
  return (
    <div className={`oh-freeze ${frozen ? "on" : ""}`}>
      <div>
        <h2 className="oh-h">Payment freeze</h2>
        <p className="oh-freeze-state" role="status">{frozen ? "Freeze active: every payment is stopped." : "Freeze off: payments follow your normal approvals."}</p>
      </div>
      <button type="button" ref={back} className={frozen ? "oh-btn" : "oh-btn oh-danger"} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {frozen ? "Lift the freeze…" : "Freeze every payment…"}
      </button>
      {open ? (
        <div className="oh-scrim" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <div className="oh-dialog" role="alertdialog" aria-modal="true" aria-labelledby="oh-fz-title" aria-describedby="oh-fz-body">
            <h2 id="oh-fz-title">{frozen ? "Lift the payment freeze?" : "Freeze every payment?"}</h2>
            <div id="oh-fz-body">
              {frozen ? (
                <ul>
                  <li>Scope: {company || "this company"} only.</li>
                  <li>Bills can be released again, each still needing the answers and approvals it needed before.</li>
                  <li>Only the owner (chairman) can lift the freeze.</li>
                </ul>
              ) : (
                <ul>
                  <li>Scope: {company || "this company"} only. No other company is affected.</li>
                  <li>Every bill release on the owner screens stops until you lift the freeze.</li>
                  <li>It does not call back a payment that was already sent by the bank or made outside Oasward.</li>
                  <li>Only the owner (chairman) can freeze or lift it. It uses your current signed-in session; it does not ask for a fresh sign-in or a written reason.</li>
                  <li>The change is written to the record of this company.</li>
                </ul>
              )}
            </div>
            <div className="oh-dialog-actions">
              <button type="button" ref={first} className="oh-btn" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className={frozen ? "oh-btn primary" : "oh-btn oh-danger solid"} onClick={confirm} disabled={busy} aria-busy={busy}>
                {busy ? "Working…" : frozen ? "Yes, lift the freeze" : "Yes, freeze every payment"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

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
                    <a className="oh-btn" href={d.href ?? "#"}>Open the record</a>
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
                    <a href={f.href}>
                      <span className={`oh-sev ${f.severity}`}><span aria-hidden="true">{f.severity === "critical" ? "▲" : "●"}</span> {TONE_WORD[f.severity]}</span>
                      <strong>{f.title}</strong>
                      <small>{f.module}{f.amount ? ` · ${f.amount}` : ""}{f.detail ? ` · ${f.detail}` : ""}</small>
                    </a>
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
