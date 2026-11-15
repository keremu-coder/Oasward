"use client";

import { useEffect, useMemo, useState } from "react";
import {
  openBills,
  activityFeed,
  ceoAlerts,
  freshVendor,
  insiderRows,
  knownVendors,
  materials,
  moneyBoard,
  nairaAboveNormal,
  priceRows,
  recordSentence,
  recordState,
  threatLevel,
  threeWay,
  topThreats,
  weeklyLines,
} from "@/lib/centre";
import { DEPARTMENTS, departmentOf, naira, nairaFull, supplierChecks, todayStamp, type Ledger, type Vendor } from "@/lib/ledger";

const PANELS = [
  ["command", "Command"],
  ["suppliers", "Suppliers"],
  ["prices", "Prices"],
  ["insiders", "Insiders"],
  ["alerts", "Alerts"],
  ["match", "Match"],
  ["materials", "Materials"],
  ["record", "Tamper"],
  ["week", "Week"],
  ["gates", "Gates"],
  ["lock", "Lockdown"],
] as const;

type Panel = (typeof PANELS)[number][0];

const MAIL_KEY = "oasward.alert.mail";

export function Centre({
  ledger,
  offline,
  company,
  onOpen,
  onFreeze,
  onChange,
}: {
  ledger: Ledger;
  offline: boolean;
  company: string;
  onOpen: (id: string) => void;
  onFreeze: (on: boolean) => void;
  onChange: (next: Ledger, message: string) => void;
}) {
  const [panel, setPanel] = useState<Panel>("command");
  const [mail, setMail] = useState("");
  const [seen, setSeen] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const level = threatLevel(ledger);
  const board = moneyBoard(ledger);
  const alerts = useMemo(() => ceoAlerts(ledger), [ledger]);

  useEffect(() => {
    try {
      setMail(localStorage.getItem(MAIL_KEY) ?? "");
    } catch {
      /* a private window can refuse storage */
    }
  }, []);

  useEffect(() => {
    const ids = alerts.map((alert) => alert.id);
    if (seen === null) {
      setSeen(ids);
      return;
    }
    const fresh = alerts.filter((alert) => !seen.includes(alert.id));
    if (fresh.length === 0) return;
    setSeen(ids);
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const alert of fresh.slice(0, 3)) {
      try {
        new Notification("Oasward", { body: `${alert.title}. ${alert.detail}` });
      } catch {
        /* the phone refused the banner */
      }
    }
  }, [alerts, seen]);

  function saveMail(value: string) {
    setMail(value);
    try {
      localStorage.setItem(MAIL_KEY, value);
    } catch {
      /* stay on this screen either way */
    }
  }

  async function allowPhone() {
    if (typeof Notification === "undefined") {
      setNote("This browser cannot raise a banner. The list on this screen still works, with or without signal.");
      return;
    }
    const permission = await Notification.requestPermission();
    setNote(permission === "granted" ? "This phone will banner a new red bill while Oasward is open." : "The phone did not allow a banner. The list on this screen is the alert.");
  }

  function mailAlert(title: string, detail: string) {
    const to = mail.trim();
    if (!to.includes("@")) {
      setNote("Write the address that should receive it. Oasward opens your mail. It does not send a text.");
      return;
    }
    const href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(`Oasward ${title}`)}&body=${encodeURIComponent(`${title}\n${detail}\n\nThis is the book, not a bank transfer.`)}`;
    window.location.href = href;
  }

  return (
    <section className="centre">
      <div className={`threat-band level-${level.level}`}>
        <div>
          <p className="kicker">{offline ? "On this device · no signal" : "On this device · signal is up"}</p>
          <h3>{level.title}</h3>
          <p>{level.sentence}</p>
        </div>
        {ledger.role === "chairman" ? (
          <button type="button" className="lockdown" onClick={() => onFreeze(!ledger.frozen)}>
            {ledger.frozen ? "Lift the lockdown" : "Lock down every payment"}
          </button>
        ) : null}
      </div>

      <div className="grid stats three">
        <article className="card">
          <span>At risk</span>
          <strong className="alert-text">{naira(board.atRisk)}</strong>
        </article>
        <article className="card">
          <span>Refused</span>
          <strong>{naira(board.stopped)}</strong>
        </article>
        <article className="card">
          <span>Held</span>
          <strong>{naira(board.held)}</strong>
        </article>
      </div>
      <details className="explain">
        <summary>What these numbers mean</summary>
        <p className="muted">At risk is a red bill or an officer’s bill still open. Refused is what the system blocked. Held is everything not yet released. None of them is a bank balance.</p>
      </details>

      <div className="chips" aria-label="Centre">
        {PANELS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={panel === id} onClick={() => setPanel(id)}>
            {label}
          </button>
        ))}
      </div>

      {note ? <p className="notice">{note}</p> : null}

      {panel === "command" ? <Command ledger={ledger} onOpen={onOpen} /> : null}
      {panel === "suppliers" ? <Suppliers ledger={ledger} /> : null}
      {panel === "prices" ? <Prices ledger={ledger} onOpen={onOpen} /> : null}
      {panel === "insiders" ? <Insiders ledger={ledger} /> : null}
      {panel === "alerts" ? (
        <Alerts alerts={alerts} mail={mail} onMail={saveMail} onAllow={allowPhone} onSend={mailAlert} onOpen={onOpen} />
      ) : null}
      {panel === "match" ? <Match ledger={ledger} onOpen={onOpen} /> : null}
      {panel === "materials" ? <Materials ledger={ledger} /> : null}
      {panel === "record" ? <Tamper ledger={ledger} /> : null}
      {panel === "week" ? <Week ledger={ledger} company={company} /> : null}
      {panel === "gates" ? <Gates ledger={ledger} onChange={onChange} /> : null}
      {panel === "lock" ? <Lock ledger={ledger} onFreeze={onFreeze} /> : null}
    </section>
  );
}

function Command({ ledger, onOpen }: { ledger: Ledger; onOpen: (id: string) => void }) {
  const threats = topThreats(ledger);
  const feed = activityFeed(ledger);
  const open = openBills(ledger);
  const byDept = DEPARTMENTS.map((name) => ({ name, total: open.filter((payment) => departmentOf(payment) === name).reduce((sum, payment) => sum + payment.amount, 0) }))
    .filter((row) => row.total > 0)
    .sort((x, y) => y.total - x.total);
  const biggest = byDept[0]?.total ?? 1;
  return (
    <>
      {byDept.length > 0 ? (
        <>
          <div className="section-title">
            <h3>Open money by department</h3>
            <p>Still to decide</p>
          </div>
          <div className="bars">
            {byDept.map((row) => (
              <div key={row.name} className="bar-row">
                <span>{row.name}</span>
                <i style={{ width: `${Math.max(6, Math.round((row.total / biggest) * 100))}%` }} />
                <b>{naira(row.total)}</b>
              </div>
            ))}
          </div>
        </>
      ) : null}
      <div className="section-title">
        <h3>Top threats</h3>
        <p>Largest red bills</p>
      </div>
      <div className="list">
        {threats.map((row) => (
          <button key={row.id} type="button" className="pile" onClick={() => onOpen(row.id)}>
            {row.id}. {nairaFull(row.amount)}. {row.title}.
          </button>
        ))}
        {threats.length === 0 ? <p className="muted">Nothing red is waiting. A bill is watched only after someone files it here. The bank still pays anything that never enters this door.</p> : null}
      </div>
      <div className="section-title">
        <h3>Activity</h3>
        <p>Newest first</p>
      </div>
      <div className="list">
        {feed.map((item) => (
          <article key={item.id} className="note">
            <p>
              <strong>{item.actor}</strong> · {item.at}
            </p>
            <p className="muted">{item.text}</p>
          </article>
        ))}
        {feed.length === 0 ? <p className="muted">Nothing has been written yet.</p> : null}
      </div>
    </>
  );
}

function Suppliers({ ledger }: { ledger: Ledger }) {
  const [picked, setPicked] = useState<string>(knownVendors()[0]?.id ?? "");
  const [draft, setDraft] = useState({ name: "", tin: "", tinValid: true, accountName: "", accountNumber: "", directors: "", shelf: false });
  const [checked, setChecked] = useState<Vendor | null>(null);
  const vendor = knownVendors().find((item) => item.id === picked) ?? knownVendors()[0];
  return (
    <>
      <p className="muted">A deal does not start until these checks are read. This is the system’s own list. It is not a credit bureau.</p>
      <label className="field">
        Supplier on the book
        <select value={vendor?.id ?? ""} onChange={(event) => setPicked(event.target.value)}>
          {knownVendors().map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {vendor ? <CheckList vendor={vendor} ledger={ledger} /> : null}

      <div className="section-title">
        <h3>Check a new supplier</h3>
        <p>Before any deal</p>
      </div>
      <form
        className="actions"
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(
            freshVendor({
              name: draft.name,
              tin: draft.tin,
              tinValid: draft.tinValid,
              accountName: draft.accountName,
              accountNumber: draft.accountNumber,
              directors: draft.directors,
              shelf: draft.shelf,
            }),
          );
        }}
      >
        <input className="counter" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Company name" aria-label="New supplier name" />
        <input className="counter" value={draft.tin} onChange={(event) => setDraft({ ...draft, tin: event.target.value })} placeholder="TIN" aria-label="TIN" />
        <input className="counter" value={draft.accountName} onChange={(event) => setDraft({ ...draft, accountName: event.target.value })} placeholder="Name on the bank account" aria-label="Name on the bank account" />
        <input className="counter" value={draft.accountNumber} onChange={(event) => setDraft({ ...draft, accountNumber: event.target.value })} placeholder="Account number" aria-label="Account number" />
        <input className="counter" value={draft.directors} onChange={(event) => setDraft({ ...draft, directors: event.target.value })} placeholder="Directors" aria-label="Directors" />
        <label className="check-line">
          <input type="checkbox" checked={draft.tinValid} onChange={(event) => setDraft({ ...draft, tinValid: event.target.checked })} /> TIN matches a tax record
        </label>
        <label className="check-line">
          <input type="checkbox" checked={draft.shelf} onChange={(event) => setDraft({ ...draft, shelf: event.target.checked })} /> Opened and invoiced in a short window
        </label>
        <button type="submit" className="primary">
          Run the check
        </button>
      </form>
      {checked ? (
        <>
          <p className="muted">{checked.name} is not saved. This only reads the rules.</p>
          <CheckList vendor={checked} ledger={ledger} />
        </>
      ) : null}
    </>
  );
}

function CheckList({ vendor, ledger }: { vendor: Vendor; ledger: Ledger }) {
  const result = supplierChecks(vendor, ledger);
  const passed = result.checks.filter((check) => check.state === "pass").length;
  const failed = result.checks.filter((check) => check.state === "fail").length;
  const open = result.checks.filter((check) => check.state === "open").length;
  return (
    <article className="card">
      <span>
        {passed} passed. {failed} failed. {open} not checked.
      </span>
      <strong>{result.band === "cleared" ? "Clear to read" : result.band === "watch" ? "Will not clear" : "Frozen"}</strong>
      <ul className="checks">
        {result.checks.map((check) => (
          <li key={check.name} className={check.state}>
            <b>{check.state === "pass" ? "Passed" : check.state === "fail" ? "Failed" : "Not checked"}</b> {check.name}. {check.detail}
          </li>
        ))}
      </ul>
    </article>
  );
}

function Prices({ ledger, onOpen }: { ledger: Ledger; onOpen: (id: string) => void }) {
  const rows = priceRows(ledger).filter((row) => row.above > 0 || row.sentence.includes("unit price"));
  const quiet = priceRows(ledger).length - rows.length;
  return (
    <>
      <p className="muted">{nairaFull(nairaAboveNormal(priceRows(ledger)))} is above a proven unit price. A bigger invoice with no quantity is not listed.</p>
      <div className="list">
        {rows.map((row) => (
          <button key={row.id} type="button" className="pile" onClick={() => onOpen(row.id)}>
            {row.id}. {row.goods}. {nairaFull(row.amount)}. {row.sentence}
          </button>
        ))}
        {rows.length === 0 ? <p className="muted">No proven price leak. A bill with no quantity is not called expensive.</p> : null}
      </div>
      {quiet > 0 ? <p className="muted">{quiet} other bills are at or under the middle, or have no pair yet.</p> : null}
    </>
  );
}

function Insiders({ ledger }: { ledger: Ledger }) {
  const rows = insiderRows(ledger).filter((row) => row.bills > 0);
  return (
    <div className="list">
      {rows.map((row) => (
        <article key={row.name} className="vendor">
          <div className="vendor-head">
            <h3>{row.name}</h3>
            <span className={`tag ${row.hard > 0 ? "hard" : "ok"}`}>{row.seat}</span>
          </div>
          <p className="muted">{row.sentence}</p>
        </article>
      ))}
      {rows.length === 0 ? <p className="muted">No one has asked for a bill yet.</p> : null}
    </div>
  );
}

function Alerts({
  alerts,
  mail,
  onMail,
  onAllow,
  onSend,
  onOpen,
}: {
  alerts: { id: string; title: string; detail: string; amount: number }[];
  mail: string;
  onMail: (value: string) => void;
  onAllow: () => void;
  onSend: (title: string, detail: string) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      <p className="muted">A red bill or a payment over the chairman line. This phone can banner it while Oasward is open. Oasward does not send a text message.</p>
      <div className="actions">
        <button type="button" onClick={onAllow}>
          Allow alerts on this phone
        </button>
        <input className="counter" value={mail} onChange={(event) => onMail(event.target.value)} placeholder="Email for a red bill" aria-label="Email for a red bill" inputMode="email" />
      </div>
      <div className="list">
        {alerts.map((alert) => (
          <article key={alert.id} className="hold">
            <button type="button" className="pile" onClick={() => onOpen(alert.id)}>
              {alert.title}. {alert.detail}
            </button>
            <button type="button" onClick={() => onSend(alert.title, alert.detail)}>
              Open this in mail
            </button>
          </article>
        ))}
        {alerts.length === 0 ? <p className="muted">Nothing red, and nothing over the line.</p> : null}
      </div>
    </>
  );
}

function Match({ ledger, onOpen }: { ledger: Ledger; onOpen: (id: string) => void }) {
  const rows = threeWay(ledger);
  return (
    <div className="list">
      {rows.map((row) => (
        <button key={row.id} type="button" className="pile" onClick={() => onOpen(row.id)}>
          {row.id}. {row.agrees ? "Order, gate and invoice agree." : "They do not agree."} Invoice {row.invoice}. {row.order} {row.gate}
        </button>
      ))}
    </div>
  );
}

function Materials({ ledger }: { ledger: Ledger }) {
  const rows = materials(ledger);
  return (
    <>
      <p className="muted">This is not a warehouse. Stock in is a gate count. What is still unpaid is who holds the bill.</p>
      <div className="list">
        {rows.map((row) => (
          <article key={row.goods} className="vendor">
            <div className="vendor-head">
              <h3>{row.goods}</h3>
              <span className="tag">{row.counted} counted</span>
            </div>
            <p className="muted">
              {row.bills} bills. {nairaFull(row.openNaira)} still open. {nairaFull(row.releasedNaira)} released in this book.
              {row.holders.length ? ` Held by ${row.holders.join(", ")}.` : ""}
            </p>
          </article>
        ))}
      </div>
    </>
  );
}

function Tamper({ ledger }: { ledger: Ledger }) {
  const [state, setState] = useState<string | null>(null);
  return (
    <>
      <p className="muted">One check. It reads the history already on this device. It does not call out.</p>
      <button
        type="button"
        className="primary"
        onClick={() => {
          const next = recordState(ledger.audit);
          setState(recordSentence(next));
        }}
      >
        Check the record
      </button>
      {state ? <p className="notice">{state}</p> : null}
    </>
  );
}

function Week({ ledger, company }: { ledger: Ledger; company: string }) {
  const lines = weeklyLines(ledger, company);
  return (
    <article className="report-sheet card">
      <h3>Week for the owner</h3>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <button type="button" className="primary" onClick={() => window.print()}>
        Print this week
      </button>
    </article>
  );
}

function Gates({ ledger, onChange }: { ledger: Ledger; onChange: (next: Ledger, message: string) => void }) {
  const [count, setCount] = useState("");
  const [total, setTotal] = useState("");
  const [names, setNames] = useState("");
  const [word, setWord] = useState("");
  const [vendorId, setVendorId] = useState(knownVendors()[0]?.id ?? "");
  const [refBill, setRefBill] = useState("");
  const [ref, setRef] = useState("");
  const vendors = knownVendors();
  const waiting = Object.keys(ledger.released).filter((id) => !ledger.paid?.[id]);
  const owner = ledger.role === "chairman";
  return (
    <>
      <p className="muted">A live bill stays shut until these are filled. This program still does not see the bank, and it still does not see the yard.</p>
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const payments = Number(count.replace(/[^\d]/g, ""));
            const naira = Number(total.replace(/[^\d]/g, ""));
            onChange(
              { ...ledger, bankList: { week: todayStamp(), count: payments, total: naira } },
              "The bank list is on the book. It is what you typed, not what the bank sent.",
            );
          }}
        >
          <span>Bank list for this week</span>
          <input className="counter" inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value)} placeholder="How many payments left the bank" aria-label="How many payments left the bank" />
          <input className="counter" inputMode="numeric" value={total} onChange={(event) => setTotal(event.target.value)} placeholder="Total that left, in naira" aria-label="Total that left the bank" />
          <button type="submit" className="primary">Save the bank list</button>
        </form>
      ) : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const related = names.split(",").map((item) => item.trim()).filter(Boolean);
            onChange({ ...ledger, relatedSet: true, related: [...(ledger.related ?? []), ...related] }, related.length ? "The other companies are named." : "You signed that no other company pays from here.");
          }}
        >
          <span>Other companies</span>
          <input className="counter" value={names} onChange={(event) => setNames(event.target.value)} placeholder="Other company names, or leave blank" aria-label="Other companies" />
          <button type="submit" className="primary">Save the other companies</button>
        </form>
      ) : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const next = word.trim().toLowerCase();
            if (next.length < 3) return;
            onChange({ ...ledger, goods: [...(ledger.goods ?? []), next] }, `${next} is now a named good.`);
          }}
        >
          <span>Add a goods word</span>
          <input className="counter" value={word} onChange={(event) => setWord(event.target.value)} placeholder="A word the bills use" aria-label="Goods word" />
          <button type="submit" className="primary">Add the word</button>
        </form>
      ) : null}
      {owner && vendors.length > 0 ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            if (!vendorId) return;
            onChange(
              {
                ...ledger,
                vendorOk: {
                  ...ledger.vendorOk,
                  [vendorId]: { family: true, papers: true, invoice: true, account: true },
                },
              },
              "You signed this vendor. The signature says you checked. It does not call the tax office.",
            );
          }}
        >
          <span>Sign a vendor</span>
          <select value={vendorId} onChange={(event) => setVendorId(event.target.value)} aria-label="Vendor to sign">
            {vendors.map((vendor) => (
              <option key={vendor.id} value={vendor.id}>
                {vendor.name}
              </option>
            ))}
          </select>
          <p className="muted">Signing says you asked about family, you saw the papers, you know the invoice is theirs, and you know the account.</p>
          <button type="submit" className="primary">Sign this vendor</button>
        </form>
      ) : null}
      {owner || ledger.role === "finance" ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            if (!refBill) return;
            onChange({ ...ledger, paid: { ...ledger.paid, [refBill]: ref.trim() } }, "The bank reference is on the bill. This program did not send the money.");
          }}
        >
          <span>Bank reference</span>
          <p className="muted">A released bill stays at risk until someone who did not ask for it files the reference the bank gave.</p>
          {waiting.length === 0 ? <p className="muted">No released bill is waiting for a reference.</p> : null}
          {waiting.length > 0 ? (
            <select value={refBill} onChange={(event) => setRefBill(event.target.value)} aria-label="Bill">
              <option value="">Choose the bill</option>
              {waiting.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          ) : null}
          <input className="counter" value={ref} onChange={(event) => setRef(event.target.value)} placeholder="Reference from the bank" aria-label="Bank reference" />
          <button type="submit" className="primary">File the reference</button>
        </form>
      ) : null}
      <p className="muted">A red bill also needs a witness note that contains the bill id. Two different gate counters have to count it. The person who asked cannot do either.</p>
    </>
  );
}

function Lock({ ledger, onFreeze }: { ledger: Ledger; onFreeze: (on: boolean) => void }) {
  return (
    <>
      <p className="muted">One tap freezes every payment in the system, on this phone, with or without signal. The bank is not frozen. A payment sent outside this door can still leave.</p>
      <button type="button" className="lockdown" onClick={() => onFreeze(!ledger.frozen)}>
        {ledger.frozen ? "Lift the lockdown" : "Lock down every payment"}
      </button>
    </>
  );
}
