"use client";

import { FreezeControl } from "./freeze";
import { useEffect, useMemo, useRef, useState } from "react";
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
  todayCards,
  growthLine,
  threeWay,
  topThreats,
  weeklyLines,
  cashPicture,
  accountHistory,
  dueOut,
} from "@/lib/centre";
import { billMoney, outsideLines, parseOrders, parseStatement, PAY_CURRENCIES, payFileCsv, payFilePain, recallLetter, sealText, type BankLine, type Exit, type PayCurrency } from "@/lib/bank";
import { readBooks } from "@/lib/books";
import { within } from "@/lib/within";
import { DEPARTMENTS, departmentOf, listedPayments, listedVendors, mandateText, naira, nairaFull, supplierChecks, todayStamp, vendorById, type Ledger, type Vendor } from "@/lib/ledger";

const PANELS = [
  ["command", "Command"],
  ["suppliers", "Suppliers"],
  ["prices", "Prices"],
  ["insiders", "Insiders"],
  ["alerts", "Alerts"],
  ["match", "Match"],
  ["materials", "Materials"],
  ["record", "Tamper"],
  ["door", "Door"],
  ["week", "Week"],
  ["gates", "Gates"],
  ["bank", "Bank"],
  ["lock", "Payment freeze"],
] as const;

type Panel = (typeof PANELS)[number][0];

function newestStatement(ledger: Ledger): string {
  return (ledger.bankLines ?? []).reduce((max, line) => (line.date > max ? line.date : max), "");
}

const MAIL_KEY = "oasward.alert.mail";

let companyFlight: Promise<{ trial?: string; brief?: { id: string; name: string; open: boolean; bills: number; waiting: number; sealed: string[] }[] }> | null = null;

function companyView() {
  companyFlight ??= fetch("/api/company")
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}))
    .finally(() => {
      companyFlight = null;
    });
  return companyFlight;
}

function keyBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) out[index] = raw.charCodeAt(index);
  return out;
}

export function Centre({
  ledger,
  offline,
  company,
  onOpen,
  onFreeze,
  onChange,
  onOpened,
  opened,
  onHome,
}: {
  ledger: Ledger;
  offline: boolean;
  company: string;
  onOpen: (id: string) => void;
  onFreeze: (on: boolean) => void;
  onChange: (next: Ledger, message: string) => void;
  onOpened?: (data: { ledger?: Ledger; company?: { name: string; seats?: Record<string, string>; vendors?: Vendor[]; payments?: { id: string }[]; live?: boolean } }) => void;
  opened?: { today?: boolean; panel?: Panel };
  onHome?: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(opened?.panel ?? "command");
  const [today, setToday] = useState(opened?.today !== false);
  const [mail, setMail] = useState("");
  const [sms, setSms] = useState("");
  const [six, setSix] = useState("");
  const [doors, setDoors] = useState<{ mail: boolean; text: boolean; limit: string | null }>({ mail: false, text: false, limit: null });
  const [seen, setSeen] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const level = threatLevel(ledger);
  const board = moneyBoard(ledger);
  const cash = useMemo(() => cashPicture(ledger), [ledger]);
  const alerts = useMemo(() => ceoAlerts(ledger), [ledger]);

  useEffect(() => {
    fetch("/api/alert")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { email?: string; sms?: string; mail?: boolean; text?: boolean; limit?: string | null } | null) => {
        if (!data) return;
        if (typeof data.email === "string") setMail(data.email);
        if (typeof data.sms === "string") setSms(data.sms);
        setDoors({ mail: Boolean(data.mail), text: Boolean(data.text), limit: typeof data.limit === "string" ? data.limit : null });
      })
      .catch(() => undefined);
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
    if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) {
      setNote("This browser cannot raise a banner. The list on this screen still works.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setNote("The phone did not allow a banner. The list on this screen is the alert.");
      return;
    }
    try {
      const ready = await navigator.serviceWorker.ready;
      const key = await fetch("/api/alert").then((response) => response.json());
      const subscription = await ready.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(key.publicKey) as BufferSource,
      });
      const saved = await fetch("/api/alert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription: subscription.toJSON(), code: six }),
      });
      const body = (await saved.json()) as { error?: string };
      setNote(saved.ok ? "This phone will be told when a new red bill appears, even if Oasward is closed. On an iPhone, add Oasward to the Home Screen once." : body.error || "This phone was not saved.");
    } catch {
      setNote("This phone could not be registered. On an iPhone, add Oasward to the Home Screen, then try again.");
    }
  }

  async function keepDoor() {
    const saved = await fetch("/api/alert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: mail, sms, code: six }),
    });
    const body = (await saved.json()) as { error?: string; mail?: boolean; text?: boolean };
    if (!saved.ok) {
      setNote(body.error || "The address was not kept.");
      return;
    }
    setDoors({ mail: Boolean(body.mail), text: Boolean(body.text), limit: doors.limit });
    setNote(body.mail || body.text ? "Kept. A new red bill will also leave by the door that is connected." : "Kept on this book. Mail and text leave once those doors are connected. This phone is the alert until then.");
  }

  async function tryDoor() {
    const saved = await fetch("/api/alert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ test: true, code: six }),
    });
    const body = (await saved.json()) as { error?: string };
    setNote(saved.ok ? "Sent. Check that inbox, including the spam folder." : body.error || "The test was not sent.");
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
      {today ? (
        <Today
          ledger={ledger}
          company={company}
          onOpen={onOpen}
          onChange={onChange}
          onFreeze={onFreeze}
          onBook={() => setToday(false)}
          onBank={() => {
            setToday(false);
            setPanel("bank");
          }}
        />
      ) : (
        <div className="book">
      <button type="button" className="today-return" onClick={() => (onHome ? onHome() : setToday(true))}>{onHome ? "‹ Home" : "Back to Today"}</button>
      <div className={`threat-band level-${level.level}`}>
        <div>
          <p className="kicker">{offline ? "On this device" : "Signal is up"}</p>
          <h3>{level.title}</h3>
          <p>{level.sentence}</p>
        </div>
        {ledger.role === "chairman" ? (
          <FreezeControl compact frozen={Boolean(ledger.frozen)} company={company} onFreeze={onFreeze} />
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
        <p className="muted">{level.sentence} At risk is a red bill or an officer’s bill still open, and in a live book also a released bill not yet confirmed paid. Refused is what this book said no to. Held is every bill not yet released. These figures are bills recorded in this book, all open bills with no date range. The bank has not confirmed them, and they leave out payments made outside Oasward.</p>
      </details>
      {cash.brought ? (
        <div className="grid stats three">
          <article className="card">
            <span>Left without this book</span>
            <strong className="alert-text">{naira(cash.leftWithoutBookNaira)}</strong>
          </article>
          <article className="card">
            <span>Left after a no</span>
            <strong>{naira(cash.leftAfterNoNaira)}</strong>
          </article>
          <article className="card">
            <span>Seen on the statement</span>
            <strong>{naira(cash.seenNaira)}</strong>
          </article>
        </div>
      ) : null}
      {ledger.watch && newestStatement(ledger) < todayStamp() && (ledger.seenOn ?? "") < todayStamp() ? (
        <p className="lock-banner" role="status">
          The account is dark{newestStatement(ledger) ? ` since ${newestStatement(ledger)}` : ""}. Paste today's statement. Until then this screen does not know what left.
        </p>
      ) : null}

      <div className="chips" aria-label="Centre">
        {PANELS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={panel === id} onClick={() => setPanel(id)}>
            {label}
          </button>
        ))}
      </div>

      {note ? <p className="notice">{note}</p> : null}

      {panel === "command" ? <Command ledger={ledger} onOpen={onOpen} /> : null}
      {panel === "suppliers" ? <Suppliers ledger={ledger} onOpened={onOpened} /> : null}
      {panel === "prices" ? <Prices ledger={ledger} onOpen={onOpen} /> : null}
      {panel === "insiders" ? <Insiders ledger={ledger} /> : null}
      {panel === "alerts" ? (
        <Alerts alerts={alerts} mail={mail} sms={sms} six={six} doors={doors} onMail={saveMail} onSms={setSms} onSix={setSix} onAllow={allowPhone} onKeep={keepDoor} onTest={tryDoor} onSend={mailAlert} onOpen={onOpen} />
      ) : null}
      {panel === "match" ? <Match ledger={ledger} onOpen={onOpen} /> : null}
      {panel === "materials" ? <Materials ledger={ledger} /> : null}
      {panel === "record" ? <Tamper ledger={ledger} /> : null}
      {panel === "door" ? <Door /> : null}
      {panel === "week" ? <Week ledger={ledger} company={company} /> : null}
      {panel === "gates" ? <Gates ledger={ledger} onChange={onChange} onOpened={onOpened} /> : null}
      {panel === "bank" ? <BankPanel ledger={ledger} company={company} onChange={onChange} /> : null}
      {panel === "lock" ? <Lock ledger={ledger} company={company} onFreeze={onFreeze} /> : null}
        </div>
      )}
    </section>
  );
}

function Today({
  ledger,
  company,
  onOpen,
  onChange,
  onFreeze,
  onBook,
  onBank,
}: {
  ledger: Ledger;
  company?: string;
  onOpen: (id: string) => void;
  onChange: (next: Ledger, message: string) => void;
  onFreeze: (on: boolean) => void;
  onBook: () => void;
  onBank: () => void;
}) {
  const card = todayCards(ledger)[0];
  const line = growthLine(ledger);
  const [trial, setTrial] = useState("");
  useEffect(() => {
    if (ledger.role !== "chairman") return;
    void companyView()
      .then((data) => {
        if (typeof data.trial === "string") setTrial(data.trial);
      })
      .catch(() => setTrial(""));
  }, [ledger.role]);
  if (!card) {
    return (
      <section className="today">
        <p className="kicker">Today</p>
        <h3>Nothing needs you.</h3>
        {trial ? <p>{trial}</p> : null}
        <p>{line}</p>
        {ledger.role === "chairman" && !ledger.pace ? (
          <button type="button" className="primary" onClick={() => onChange({ ...ledger, pace: true }, "Pace is on. A clean bill can move.")}>
            Let finance move a clean bill
          </button>
        ) : null}
        <button type="button" className="ghost" onClick={onBook}>See the book</button>
      </section>
    );
  }
  return (
    <section className="today">
      <p className="kicker">Today</p>
      <h3>{card.title}</h3>
      {trial ? <p>{trial}</p> : null}
      <p>{card.line}</p>
      {card.action === "open" && card.billId ? (
        <button type="button" className="primary" onClick={() => onOpen(card.billId!)}>Open it</button>
      ) : null}
      {card.action === "seal" && card.currency ? (
        <button type="button" className="primary" onClick={() => onChange({ ...ledger, issue: true, issueCurrency: card.currency }, "The file is sealed.")}>
          Seal the file
        </button>
      ) : null}
      {card.action === "bank" ? (
        <button type="button" className="primary" onClick={onBank}>Open the account</button>
      ) : null}
      {card.action === "lift" ? (
        <FreezeControl compact frozen company={company ?? ""} onFreeze={onFreeze} />
      ) : null}
      {ledger.role === "chairman" && !ledger.pace ? (
        <button type="button" className="ghost" onClick={() => onChange({ ...ledger, pace: true }, "Pace is on. A clean bill can move.")}>
          Let finance move a clean bill
        </button>
      ) : null}
      <button type="button" className="ghost" onClick={onBook}>See the book</button>
    </section>
  );
}

function Scan({ mark, tone, name, amount, onClick }: { mark: string; tone: "bad" | "ok" | "quiet"; name: string; amount: string; onClick?: () => void }) {
  if (onClick) {
    return (
      <button type="button" className={`scan ${tone}`} onClick={onClick}>
        <b>{mark}</b>
        <span>{name}</span>
        <strong>{amount}</strong>
      </button>
    );
  }
  return (
    <article className={`scan ${tone}`}>
      <b>{mark}</b>
      <span>{name}</span>
      <strong>{amount}</strong>
    </article>
  );
}

function Command({ ledger, onOpen }: { ledger: Ledger; onOpen: (id: string) => void }) {
  const threats = topThreats(ledger);
  const feed = activityFeed(ledger);
  const open = openBills(ledger);
  const [brief, setBrief] = useState<{ id: string; name: string; open: boolean; bills: number; waiting: number; sealed: string[] }[]>([]);
  useEffect(() => {
    if (ledger.role !== "chairman") return;
    void companyView()
      .then((data) => {
        if (Array.isArray(data.brief)) setBrief(data.brief);
      })
      .catch(() => setBrief([]));
  }, [ledger.role]);
  const byDept = DEPARTMENTS.map((name) => ({ name, total: open.filter((payment) => departmentOf(payment) === name).reduce((sum, payment) => sum + payment.amount, 0) }))
    .filter((row) => row.total > 0)
    .sort((x, y) => y.total - x.total);
  const biggest = byDept[0]?.total ?? 1;
  const history = ledger.watch ? accountHistory(ledger).slice(0, 5) : [];
  return (
    <>
      {brief.length > 0 ? (
        <>
          <div className="section-title">
            <h3>The group</h3>
            <p>Each company stays its own book</p>
          </div>
          {brief.map((row) => (
            <Scan key={row.id} mark={row.open ? "Open" : "Book"} tone={row.waiting > 0 ? "bad" : "ok"} name={row.name} amount={row.waiting > 0 ? `${row.waiting} waiting` : "Quiet"} />
          ))}
        </>
      ) : null}
      {history.length > 0 ? (
        <>
          <div className="section-title">
            <h3>Account history</h3>
            <p>Newest first</p>
          </div>
          {history.map((row) => (
            <Scan
              key={row.id}
              mark={row.tone === "alert" ? "Out" : row.title === "Money in" ? "In" : "Seen"}
              tone={row.tone === "alert" ? "bad" : row.tone === "ok" ? "ok" : "quiet"}
              name={row.detail.split(". ")[0]}
              amount={naira(row.amount)}
            />
          ))}
        </>
      ) : null}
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
          <Scan key={row.id} mark="Needs you" tone="bad" name={row.detail.split(". ")[0]} amount={naira(row.amount)} onClick={() => onOpen(row.id)} />
        ))}
        {threats.length === 0 ? <p className="muted">Nothing needs you here.</p> : null}
      </div>
      <div className="section-title">
        <h3>Activity</h3>
        <p>Newest first</p>
      </div>
      <div className="list">
        {feed.map((item) => (
          <Scan key={item.id} mark={item.tone === "alert" ? "Note" : "Done"} tone={item.tone === "alert" ? "bad" : "quiet"} name={item.text} amount={item.actor} />
        ))}
        {feed.length === 0 ? <p className="muted">Nothing has been written yet.</p> : null}
      </div>
    </>
  );
}

function Suppliers({ ledger, onOpened }: { ledger: Ledger; onOpened?: (data: { company?: { name: string; vendors?: Vendor[]; payments?: { id: string }[]; live?: boolean; seats?: Record<string, string> } }) => void }) {
  const [picked, setPicked] = useState<string>(knownVendors()[0]?.id ?? "");
  const [draft, setDraft] = useState({ name: "", tin: "", accountName: "", accountNumber: "", directors: "", shelf: false });
  const [checked, setChecked] = useState<Vendor | null>(null);
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const vendor = knownVendors().find((item) => item.id === picked) ?? knownVendors()[0];
  async function askRegister() {
    if (!vendor) return;
    setAsking(true);
    setAsked(null);
    try {
      const res = await fetch("/api/company", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkVendor: vendor.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAsked(data.error ?? "The public register did not answer.");
        return;
      }
      if (data.company) onOpened?.({ company: data.company });
      setAsked(data.checked?.note ?? "The register answered.");
    } catch {
      setAsked("The public register did not answer. Nothing was assumed.");
    } finally {
      setAsking(false);
    }
  }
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
      {vendor ? (
        <div className="actions">
          <button type="button" onClick={() => void askRegister()} disabled={asking}>
            {asking ? "Asking the register" : "Look this name up on the public register"}
          </button>
          {asked ? <p className="fine-print">{asked}</p> : null}
        </div>
      ) : null}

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
              tinValid: false,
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
        <p className="muted">A tax number or a director typed here is not a check.</p>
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
          <button key={row.id} type="button" className="scan bad" onClick={() => onOpen(row.id)}>
            <b>High</b>
            <span>{row.goods} · {row.vendor}</span>
            <strong>{naira(row.above || row.amount)}</strong>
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
        <Scan key={row.name} mark={row.hard > 0 ? "Watch" : "Quiet"} tone={row.hard > 0 ? "bad" : "ok"} name={row.name} amount={row.seat} />
      ))}
      {rows.length === 0 ? <p className="muted">No one has asked for a bill yet.</p> : null}
    </div>
  );
}

function Alerts({
  alerts,
  mail,
  sms,
  six,
  doors,
  onMail,
  onSms,
  onSix,
  onAllow,
  onKeep,
  onTest,
  onSend,
  onOpen,
}: {
  alerts: { id: string; title: string; detail: string; amount: number }[];
  mail: string;
  sms: string;
  six: string;
  doors: { mail: boolean; text: boolean; limit: string | null };
  onMail: (value: string) => void;
  onSms: (value: string) => void;
  onSix: (value: string) => void;
  onAllow: () => void;
  onKeep: () => void;
  onTest: () => void;
  onSend: (title: string, detail: string) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      <p className="muted">A new red bill can reach this phone when Oasward is closed. The amount is not in that banner. Changing where it goes needs the six numbers from your phone. A stolen sign-in is not enough. {doors.limit ? doors.limit : doors.mail ? "Mail will go to the address you keep. The old address is told." : "Mail is not connected on this server yet, so a red bill is not emailed."} {doors.text ? "A text will go to the number you keep. The old number is told." : "Text is not connected on this server yet, so a red bill is not sent as a message."} WhatsApp is not connected.</p>
      <div className="actions">
        <input className="counter" value={six} onChange={(event) => onSix(event.target.value)} placeholder="Six numbers from your phone" aria-label="Six numbers to change where alerts go" inputMode="numeric" autoComplete="one-time-code" />
        <button type="button" onClick={onAllow}>
          Alert this phone
        </button>
        <input className="counter" value={mail} onChange={(event) => onMail(event.target.value)} placeholder="Email" aria-label="Email for a red bill" inputMode="email" />
        <input className="counter" value={sms} onChange={(event) => onSms(event.target.value)} placeholder="Phone for a text" aria-label="Phone for a text" inputMode="tel" />
        <button type="button" onClick={onKeep}>
          Keep
        </button>
        <button type="button" onClick={onTest}>
          Send a test
        </button>
      </div>
      <div className="list">
        {alerts.map((alert) => (
          <article key={alert.id} className="hold">
            <button type="button" className="scan bad" onClick={() => onOpen(alert.id)}>
              <b>Needs you</b>
              <span>{alert.title.split(" · ").slice(-1)[0]}</span>
              <strong>{naira(alert.amount)}</strong>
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
        <button key={row.id} type="button" className={`scan ${row.agrees ? "ok" : "bad"}`} onClick={() => onOpen(row.id)}>
          <b>{row.agrees ? "Agrees" : "No"}</b>
          <span>{row.vendor}</span>
          <strong>{row.invoice.split(" · ").slice(-1)[0]}</strong>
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
          <Scan key={row.goods} mark={row.openNaira > 0 ? "Open" : "Held"} tone={row.openNaira > 0 ? "quiet" : "ok"} name={row.goods} amount={naira(row.openNaira)} />
        ))}
      </div>
    </>
  );
}

function Door() {
  const [held, setHeld] = useState("");
  const [once, setOnce] = useState("");
  const [file, setFile] = useState("");
  const [report, setReport] = useState("");
  const [note, setNote] = useState<string | null>(null);

  async function post(body: object) {
    const res = await fetch("/api/adopt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNote(data.error ?? "That was not done.");
      return null;
    }
    return data;
  }

  return (
    <div className="list">
      <p className="muted">Your user list. Your key. A report an auditor can check. A file from the system you already run. This is not a live connection, and it is not an auditor's signature.</p>
      <div className="actions">
        <button
          type="button"
          className="primary"
          onClick={() => {
            void post({ makeKey: true, privateKey: held }).then((data) => {
              if (!data?.privateKey) return;
              setOnce(data.privateKey);
              setHeld(data.privateKey);
              setNote("Save this key. It is not stored. It will not be shown again.");
            });
          }}
        >
          Make the company key
        </button>
        {once ? (
          <button type="button" className="keybox" onClick={() => void navigator.clipboard?.writeText(once).then(() => setNote("The key is copied. Keep it off this phone."))}>
            <span style={{ wordBreak: "break-all" }}>{once}</span>
            <em>Tap to copy. Then put it somewhere this server cannot see.</em>
          </button>
        ) : null}
        <input className="counter" value={held} onChange={(event) => setHeld(event.target.value)} placeholder="Paste the company key to sign" aria-label="Company key" autoComplete="off" />
        <button
          type="button"
          onClick={() => {
            void post({ sign: true, privateKey: held }).then((data) => {
              if (!data?.text) return;
              setReport(data.text);
              setNote("The report is signed with the company key. This server did not keep the key.");
            });
          }}
        >
          Sign the book report
        </button>
        <textarea value={report} onChange={(event) => setReport(event.target.value)} placeholder="The book report appears here. Paste one to check it." aria-label="Book report" />
        <button
          type="button"
          onClick={() => {
            void post({ text: report }).then((data) => {
              if (!data) return;
              setNote(data.ok ? `${data.company}. ${data.history}. Issued ${data.issued}. The company signature matches.` : (data.reason ?? "This is not a book report."));
            });
          }}
        >
          Check this report
        </button>
      </div>
      <div className="actions">
        <textarea value={file} onChange={(event) => setFile(event.target.value)} placeholder={"name,role\nAda Okonkwo,finance\n\nOr a file with [people], [vendors] and [invoices]."} aria-label="File from the company system" />
        <button
          type="button"
          className="primary"
          onClick={() => {
            void post({ file }).then(async (data) => {
              if (!data) return;
              let invoices = "";
              if (data.invoices) {
                const res = await fetch("/api/company", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invoices: data.invoices }) });
                const body = await res.json().catch(() => ({}));
                invoices = res.ok ? ` ${body.count ?? 0} invoices were filed.` : ` ${body.error ?? "The invoices were not filed."}`;
              }
              setNote(`${data.addedPeople ?? 0} people added. ${data.addedVendors ?? 0} vendors added. A vendor from a file is not approved.${data.stopped ? ` ${data.stopped}` : ""}${invoices}`);
            });
          }}
        >
          Bring this file in
        </button>
        <button
          type="button"
          onClick={() => {
            void fetch("/api/adopt")
              .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
              .then(({ ok, data }) => {
                if (!ok) {
                  setNote(data.error ?? "The file was not made.");
                  return;
                }
                setFile(data.file ?? "");
                setNote(data.hasKey ? "The book file is in the box. It has no private key." : "The book file is in the box. Make the company key before an auditor can check a signature.");
              })
              .catch(() => setNote("The file was not made."));
          }}
        >
          Copy this company's file
        </button>
      </div>
      {note ? <p className="notice">{note}</p> : null}
    </div>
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

function sealForText(ledger: Ledger, code: PayCurrency): string {
  const sealed = ledger.seals?.[code] ?? (ledger.issued?.currency === code ? ledger.issued : undefined);
  if (!sealed) return "Seal it before it is uploaded. Until then a typed transfer in this currency cannot be called outside the file.";
  return `Sealed ${sealed.at}. A ${code} debit that is not in it is outside the file.`;
}

function Books({ onOpened }: { onOpened: (data: { ledger?: Ledger; company?: { name: string; seats?: Record<string, string>; vendors?: Vendor[]; payments?: { id: string }[]; live?: boolean } }) => void }) {
  const [rows, setRows] = useState<{ id: string; name: string }[]>([]);
  const [open, setOpen] = useState("home");
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    void fetch("/api/company")
      .then((res) => res.json())
      .then((data) => {
        if (!data.group) return;
        setRows(data.group.companies ?? []);
        setOpen(data.group.open ?? "home");
      })
      .catch(() => setNote("The company list did not open."));
  }, []);
  const [busy, setBusy] = useState(false);
  async function send(body: { open?: string; newCompany?: string }) {
    if (busy) return;
    setBusy(true);
    setNote("Opening…");
    try {
      const res = await fetch("/api/company", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: within(60000) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNote(data.error ?? "That company did not open.");
        return;
      }
      if (data.group) {
        setRows(data.group.companies ?? []);
        setOpen(data.group.open ?? "home");
      }
      setName("");
      setNote(null);
      onOpened(data);
    } catch {
      setNote("The connection is slow. Wait a moment and open the company again, or refresh this page.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim().length < 2) return;
        void send({ newCompany: name.trim() });
      }}
    >
      <span>Companies on this install</span>
      <p className="muted">Each company has its own bills, its own chairs and its own codes. A code for one company does not open another.</p>
      <button type="button" disabled={busy} onClick={() => void send({ open: "home" })}>{open === "home" ? "First book, open now" : "Open the first book"}</button>
      {rows.map((row) => (
        <button key={row.id} type="button" disabled={busy} onClick={() => void send({ open: row.id })}>
          {open === row.id ? `${row.name}, open now` : `Open ${row.name}`}
        </button>
      ))}
      <input className="counter" value={name} onChange={(event) => setName(event.target.value)} placeholder="Another company name" aria-label="Another company name" />
      <button type="submit" className="primary" disabled={busy}>Add that company</button>
      {note ? <p className="block-note">{note}</p> : null}
    </form>
  );
}

function Gates({ ledger, onChange, onOpened }: { ledger: Ledger; onChange: (next: Ledger, message: string) => void; onOpened?: (data: { ledger?: Ledger; company?: { name: string; seats?: Record<string, string>; vendors?: Vendor[]; payments?: { id: string }[]; live?: boolean } }) => void }) {
  const [count, setCount] = useState("");
  const [total, setTotal] = useState("");
  const [names, setNames] = useState("");
  const [word, setWord] = useState("");
  const [vendorId, setVendorId] = useState(knownVendors()[0]?.id ?? "");
  const [refBill, setRefBill] = useState("");
  const [ref, setRef] = useState("");
  const [plantName, setPlantName] = useState("");
  const [plantAccount, setPlantAccount] = useState("");
  const [plantBic, setPlantBic] = useState("");
  const [invoiceList, setInvoiceList] = useState("");
  const [ceilingGoods, setCeilingGoods] = useState("");
  const [ceilingNaira, setCeilingNaira] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const vendors = knownVendors();
  const waiting = Object.keys(ledger.released).filter((id) => !ledger.paid?.[id]);
  const owner = ledger.role === "chairman";
  return (
    <>
      <p className="muted">A live bill stays shut until the gates are filled. The statement you paste is the one the bank gave you.</p>
      {owner && onOpened ? <Books onOpened={onOpened} /> : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            onChange({ ...ledger, deputySeal: !ledger.deputySeal }, ledger.deputySeal ? "Only the owner seals." : "Finance may seal at or under the line.");
          }}
        >
          <span>Who seals the file</span>
          <p className="muted">{ledger.deputySeal ? "Finance may seal a file when every bill in it is at or under the line. A larger bill stays with the owner." : "Only the owner seals. Turn this on when finance should seal the ordinary files."}</p>
          <button type="submit" className="primary">{ledger.deputySeal ? "Keep the seal with the owner" : "Let finance seal under the line"}</button>
        </form>
      ) : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            onChange(
              { ...ledger, pace: !ledger.pace },
              ledger.pace ? "Pace is off. Every live bill waits for you." : "Pace is on. A clean bill under the line can move. A red bill still waits.",
            );
          }}
        >
          <span>How fast a clean bill moves</span>
          <p className="muted">{ledger.pace ? "Finance may release a clean bill under the line. A red bill still waits for you. The truck is still not seen." : "Every live bill waits for you, including a clean one. Turn this on when a clean bill should move the same day."}</p>
          <button type="submit" className="primary">{ledger.pace ? "Keep every bill with me" : "Let finance move a clean bill"}</button>
        </form>
      ) : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            void fetch("/api/company", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invoices: invoiceList }) }).then(async (res) => {
              const data = await res.json().catch(() => ({}));
              if (!res.ok) {
                setNote(data.error ?? "The invoices were not brought in.");
                return;
              }
              setInvoiceList("");
              setNote(data.count ? `${data.count} invoices are on the book. Each one still has to pass the gates.` : "The invoices are on the book.");
              if (data.company) onOpened?.({ company: data.company });
            });
          }}
        >
          <span>Invoice list from the other system</span>
          <textarea className="counter" value={invoiceList} onChange={(event) => setInvoiceList(event.target.value)} placeholder={"Vendor, Amount, Currency, Invoice, Site, Purpose, Account\nHarbor Mills, 1500000, NGN, INV-9, Obajana, Cement supply, 0123456789"} aria-label="Invoice list" />
          <p className="muted">These become bills. They are not released. A row that does not fit is refused.</p>
          <button type="submit" className="primary">Bring in the invoices</button>
          {note ? <p className="block-note">{note}</p> : null}
        </form>
      ) : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const picked = (event.currentTarget.elements.namedItem("currency") as HTMLSelectElement).value;
            onChange({ ...ledger, currency: picked as Ledger["currency"] }, `This book is ${picked}. A figure is not converted.`);
          }}
        >
          <span>Currency of this book</span>
          <select name="currency" defaultValue={ledger.currency ?? "NGN"} aria-label="Currency" disabled={Boolean(ledger.issued)}>
            {PAY_CURRENCIES.map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
          <p className="muted">{ledger.issued ? "A file is sealed. The currency stays." : "Naira, dollar, euro, pound, yuan, or Hong Kong dollar. Nothing is converted."}</p>
          <button type="submit" className="primary" disabled={Boolean(ledger.issued)}>Set the currency</button>
        </form>
      ) : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const account = plantAccount.replace(/\s+/g, "").toUpperCase();
            const bic = plantBic.replace(/\s+/g, "").toUpperCase();
            if (plantName.trim().length < 2 || account.length < 8) return;
            onChange(
              { ...ledger, plants: [...(ledger.plants ?? []), { id: `plt-${account}`, name: plantName.trim(), account, ...(bic ? { bic } : {}) }] },
              `${plantName.trim()} is on the book. A bill has to name that plant.`,
            );
            setPlantName("");
            setPlantAccount("");
            setPlantBic("");
          }}
        >
          <span>Plant and the account it pays from</span>
          <input className="counter" value={plantName} onChange={(event) => setPlantName(event.target.value)} placeholder="Plant name" aria-label="Plant name" />
          <input className="counter" value={plantAccount} onChange={(event) => setPlantAccount(event.target.value)} placeholder="Account or IBAN" aria-label="Plant account" />
          <input className="counter" value={plantBic} onChange={(event) => setPlantBic(event.target.value)} placeholder="Bank code, if you have it" aria-label="Bank code" />
          <button type="submit" className="primary">Add the plant</button>
        </form>
      ) : null}
      {owner ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const goods = ceilingGoods.trim().toLowerCase();
            const unitNaira = Number(ceilingNaira.replace(/[^\d]/g, ""));
            if (!/^[a-z]{3,24}$/.test(goods) || !unitNaira) return;
            const rest = (ledger.ceilings ?? []).filter((item) => !(item.goods === goods && (item.currency ?? "NGN") === (ledger.currency ?? "NGN")));
            onChange(
              { ...ledger, ceilings: [...rest, { goods, unitNaira, currency: ledger.currency ?? "NGN" }] },
              `The ceiling for ${goods} is set in ${ledger.currency ?? "NGN"}. It is your number, not the market.`,
            );
            setCeilingGoods("");
            setCeilingNaira("");
          }}
        >
          <span>Price ceiling</span>
          <input className="counter" value={ceilingGoods} onChange={(event) => setCeilingGoods(event.target.value)} placeholder="Goods word, such as diesel" aria-label="Goods word for the ceiling" />
          <input className="counter" inputMode="numeric" value={ceilingNaira} onChange={(event) => setCeilingNaira(event.target.value)} placeholder="Highest naira for one unit" aria-label="Unit ceiling" />
          <button type="submit" className="primary">Set the ceiling</button>
        </form>
      ) : null}
      {owner && vendors.length > 0 ? (
        <p className="muted">A CAC number, a tax number, or a director typed here is not a check. Look the company name up. Only what the public search returns can pass.</p>
      ) : null}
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

function Expected({ ledger }: { ledger: Ledger }) {
  const due = dueOut(ledger);
  if (due.length === 0) return <p className="muted">Nothing is expected to leave that is not already on the statement. A released bill, a standing order that is due, and a pass written for today show here before the bank moves.</p>;
  return (
    <article className="card">
      <h3>Already in the book</h3>
      <p className="muted">These amounts are spoken for before a statement line arrives. The bank has not confirmed them.</p>
      {due.map((row) => (
        <p key={row.label} className="muted">
          {row.label} · {row.currency} {nairaFull(row.amount)}
        </p>
      ))}
    </article>
  );
}

function Ways({ ledger, company, onChange }: { ledger: Ledger; company: string; onChange: (next: Ledger, message: string) => void }) {
  const [way, setWay] = useState<Exit["way"]>("standing");
  const [holder, setHolder] = useState("");
  const [account, setAccount] = useState("");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("1");
  const [passWay, setPassWay] = useState<"app" | "branch">("app");
  const [passHolder, setPassHolder] = useState("");
  const [passAccount, setPassAccount] = useState("");
  const [passAmount, setPassAmount] = useState("");
  const [who, setWho] = useState("");
  const [answer, setAnswer] = useState("");
  const owner = ledger.role === "chairman";
  const canWrite = owner || ledger.role === "finance";
  const exits = ledger.exits ?? [];
  const outside = outsideLines(ledger.bankLines, listedPayments(), listedVendors(), ledger, ledger.exits, ledger.passes);
  const open = outside.filter((line) => !ledger.answers?.[line.id]);
  const people = exits.filter((exit) => (exit.way === "app" || exit.way === "branch") && !exit.closed);
  return (
    <>
      <article className="card">
        <h3>Other ways out</h3>
        <p className="muted">
          {ledger.exitsSet
            ? "These are the only ways besides the payment file. An empty list means the file is the only way."
            : "Name the bank app, the branch, and every standing order, or sign that the payment file is the only way. Until then nothing else leaves."}
        </p>
        {exits.length === 0 ? <p className="muted">No other way is named.</p> : null}
        {exits.map((exit) => (
          <p key={exit.id} className="muted">
            {exit.way === "standing" ? "Standing order" : exit.way === "app" ? "Bank app" : "Branch"} · {exit.holder} · {exit.currency} {nairaFull(exit.amount)}
            {exit.account ? ` · ${exit.account} · day ${exit.day}` : ""}
            {exit.closed ? ` · closed ${exit.closed}` : ""}
            {owner && !exit.closed ? (
              <>
                {" "}
                <button
                  type="button"
                  onClick={() =>
                    onChange(
                      { ...ledger, exits: exits.map((item) => (item.id === exit.id ? { ...item, closed: "close" } : item)) },
                      "That way out is closed.",
                    )
                  }
                >
                  Close
                </button>
              </>
            ) : null}
          </p>
        ))}
        {owner ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const draft = {
                id: "",
                way,
                holder,
                account: way === "standing" ? account : "",
                amount: Number(amount.replace(/,/g, "")),
                day: way === "standing" ? Number(day) : 0,
                currency: (ledger.currency ?? "NGN") as "NGN",
              };
              onChange({ ...ledger, exits: [...exits, draft] }, "That way out is on the book.");
              setHolder("");
              setAccount("");
              setAmount("");
            }}
          >
            <span>Add a way out</span>
            <select value={way} onChange={(event) => setWay(event.target.value as Exit["way"])} aria-label="Kind of way out">
              <option value="standing">Standing order</option>
              <option value="app">Bank app</option>
              <option value="branch">Branch</option>
            </select>
            <input className="counter" value={holder} onChange={(event) => setHolder(event.target.value)} placeholder={way === "standing" ? "Name of the standing order" : "Person who can pay"} aria-label="Who" />
            {way === "standing" ? <input className="counter" value={account} onChange={(event) => setAccount(event.target.value)} placeholder="Account it pays" aria-label="Standing order account" /> : null}
            <input className="counter" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder={way === "standing" ? "Amount, whole units" : "Most one pass can be"} aria-label="Amount" />
            {way === "standing" ? <input className="counter" inputMode="numeric" value={day} onChange={(event) => setDay(event.target.value)} placeholder="Day of the month, 1 to 28" aria-label="Day of the month" /> : null}
            <button type="submit" className="primary">Add it</button>
          </form>
        ) : null}
        {owner && !ledger.exitsSet ? (
          <button type="button" className="primary" onClick={() => onChange({ ...ledger, exitsSet: true }, "The ways out are signed.")}>
            {exits.length === 0 ? "The payment file is the only way" : "These are all the ways"}
          </button>
        ) : null}
      </article>
      {canWrite && people.length > 0 ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            onChange(
              {
                ...ledger,
                passes: [...(ledger.passes ?? []), { id: "", at: "", way: passWay, holder: passHolder, account: passAccount, amount: Number(passAmount.replace(/,/g, "")), currency: ledger.currency ?? "NGN", exitId: "" }],
              },
              "The pass is written. It works today only if the narration carries it.",
            );
            setPassAmount("");
            setPassAccount("");
          }}
        >
          <span>Pass for the bank app or a branch</span>
          <p className="muted">Write it before they pay. You cannot write one for yourself. The bank still has to be asked to refuse a payment that does not carry it.</p>
          <select value={passWay} onChange={(event) => setPassWay(event.target.value as "app" | "branch")} aria-label="Where the pass is used">
            <option value="app">Bank app</option>
            <option value="branch">Branch</option>
          </select>
          <select value={passHolder} onChange={(event) => setPassHolder(event.target.value)} aria-label="Person the pass is for">
            <option value="">Who will pay</option>
            {people.filter((exit) => exit.way === passWay).map((exit) => (
              <option key={exit.id} value={exit.holder}>{exit.holder}</option>
            ))}
          </select>
          <input className="counter" value={passAccount} onChange={(event) => setPassAccount(event.target.value)} placeholder="Account it pays" aria-label="Pass account" />
          <input className="counter" inputMode="numeric" value={passAmount} onChange={(event) => setPassAmount(event.target.value)} placeholder="Amount, whole units" aria-label="Pass amount" />
          <button type="submit" className="primary">Write the pass</button>
        </form>
      ) : null}
      {(ledger.passes ?? []).length > 0 ? (
        <article className="card">
          <h3>Passes</h3>
          {(ledger.passes ?? []).map((pass) => (
            <p key={pass.id} className="muted">
              {pass.id} · {pass.at} · {pass.holder} · {pass.currency} {nairaFull(pass.amount)} · {pass.account}
            </p>
          ))}
        </article>
      ) : null}
      {open.map((line) => (
        <article className="card" key={line.id}>
          <h3>Outside the book</h3>
          <p className="muted">{nairaFull(line.amount)} on {line.date}. {line.narration || "No narration"}. This was not written here before it left.</p>
          <textarea readOnly value={recallLetter(company, line, ledger.exits)} aria-label="Letter to the bank" />
          {owner ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onChange(
                  {
                    ...ledger,
                    answers: { ...ledger.answers, [line.id]: { at: "", kind: who ? "named" : "recalled", holder: who, note: answer } },
                  },
                  who ? "The person is named and that way out is closed." : "The recall is on the book.",
                );
                setAnswer("");
                setWho("");
              }}
            >
              <span>What the bank said</span>
              <select value={who} onChange={(event) => setWho(event.target.value)} aria-label="Who authorised it">
                <option value="">The bank recalled it</option>
                {people.map((exit) => (
                  <option key={exit.id} value={exit.holder}>{exit.holder} authorised it</option>
                ))}
              </select>
              <textarea className="counter" value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="What the bank wrote back" aria-label="The bank's answer" />
              <button type="submit" className="primary">File the answer</button>
            </form>
          ) : (
            <p className="muted">Only the owner can file what the bank said. Nothing else leaves until then.</p>
          )}
        </article>
      ))}
    </>
  );
}

export function BankPanel({ ledger, company, onChange }: { ledger: Ledger; company: string; onChange: (next: Ledger, message: string) => void }) {
  const [statement, setStatement] = useState("");
  const [orders, setOrders] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [bankMail, setBankMail] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [feed, setFeed] = useState<{ ready: boolean; linked: boolean; account: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cash = cashPicture(ledger);
  const canBring = ledger.role === "chairman" || ledger.role === "finance";
  useEffect(() => {
    if (!canBring) return;
    void fetch("/api/bank")
      .then((response) => response.json())
      .then((data: { ready?: boolean; linked?: boolean; account?: string }) => {
        setFeed({ ready: Boolean(data.ready), linked: Boolean(data.linked), account: data.account ?? "" });
      })
      .catch(() => {});
    if (typeof window !== "undefined" && window.location.search.includes("bank=linked")) setNote("The account is linked. Pull the list. It is the bank at this moment, not a hold.");
    if (typeof window !== "undefined" && window.location.search.includes("bank=refused")) setNote("The bank did not confirm the account. Nothing was linked.");
  }, [canBring]);
  const known = new Map(listedPayments().map((payment) => [payment.id, payment]));
  const seen = new Set(cash.matches.filter((match) => ledger.released[match.billId] && !ledger.rejected[match.billId]).map((match) => match.billId));
  const waitingIds = cash.brought ? cash.notSeen.map((row) => row.id) : Object.keys(ledger.released).filter((id) => !ledger.rejected[id]);
  const waiting = waitingIds.map((id) => known.get(id)).filter((payment): payment is NonNullable<typeof payment> => Boolean(payment));
  const file = payFileCsv(
    waiting.map((payment) => {
      const vendor = vendorById(payment.vendorId);
      return {
        id: payment.id,
        account: vendor.accountNumber.replace(/\D/g, ""),
        accountName: vendor.accountName,
        amount: payment.amount,
        purpose: payment.purpose,
      };
    }),
  );
  const codes = [...new Set(waiting.map((payment) => billMoney(payment, ledger.currency)))];
  const [which, setWhich] = useState<PayCurrency | "">("");
  const code: PayCurrency = codes.includes((which || codes[0] || ledger.currency || "NGN") as PayCurrency)
    ? ((which || codes[0] || ledger.currency || "NGN") as PayCurrency)
    : "NGN";
  const pain = payFilePain(
    company || "This company",
    todayStamp(),
    waiting
      .filter((payment) => billMoney(payment, ledger.currency) === code)
      .map((payment) => {
        const vendor = vendorById(payment.vendorId);
        const plant = (ledger.plants ?? []).find((item) => item.name.toLowerCase() === payment.site.trim().toLowerCase());
        return {
          id: payment.id,
          debtorAccount: plant?.account ?? "",
          debtorName: plant?.name || company || "This company",
          debtorBic: plant?.bic,
          creditorAccount: vendor.accountNumber,
          creditorName: vendor.accountName,
          amount: payment.amount,
          purpose: payment.purpose,
        };
      }),
    code,
  );
  const [seal, setSeal] = useState("");
  const [handed, setHanded] = useState("");
  const [handedSeal, setHandedSeal] = useState("");
  useEffect(() => {
    let live = true;
    void sealText(pain.xml).then((value) => {
      if (live) setSeal(value);
    });
    return () => {
      live = false;
    };
  }, [pain.xml]);
  async function copyFile() {
    try {
      await navigator.clipboard.writeText(file);
      setNote("The file is copied. Give it to the bank. This program cannot make the bank use it.");
    } catch {
      setNote("The copy failed. Select the file and copy it yourself.");
    }
  }
  return (
    <>
      <p className="muted">
        This book does not sit on the account. The bank still pays. A released bill is a file you hand the bank. A standing order is written here before it leaves. The bank app and a branch need a pass written here first, and the narration has to carry that pass. Anything else is invisible only until the next paste. Then the letter is ready, and nothing else leaves until you file what the bank said.
      </p>
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          void navigator.clipboard.writeText(mandateText(ledger, company)).then(
            () => setNote("The letter is copied. Take it to the bank and ask them to confirm the restriction in writing."),
            () => setNote("The copy failed. Select the mandate and copy it yourself."),
          );
        }}
      >
        <span>Mandate for the bank</span>
        <textarea readOnly value={mandateText(ledger, company)} aria-label="Bank mandate" />
        <button type="submit" className="primary">Copy the mandate</button>
      </form>
      <Expected ledger={ledger} />
      <Ways ledger={ledger} company={company} onChange={onChange} />
      {ledger.role === "chairman" ? (
        <label className="check">
          <input
            type="checkbox"
            checked={Boolean(ledger.watch)}
            onChange={(event) =>
              onChange(
                { ...ledger, watch: event.target.checked },
                event.target.checked ? "Account watch is on. A line that does not belong is flagged." : "Account watch is off.",
              )
            }
          />
          <span>Watch the account. A debit that is not in the sealed file, a standing order, or a pass holds every new release until you file what the bank said.</span>
        </label>
      ) : null}
      {ledger.watch ? (
        accountHistory(ledger).length === 0 ? (
          <p className="muted">Nothing on the history yet. When a statement is pasted, the lines stay here.</p>
        ) : (
          accountHistory(ledger).slice(0, 20).map((row) => (
            <Scan
              key={row.id}
              mark={row.tone === "alert" ? "Out" : row.title === "Money in" ? "In" : "Seen"}
              tone={row.tone === "alert" ? "bad" : row.tone === "ok" ? "ok" : "quiet"}
              name={row.detail.split(". ")[0]}
              amount={naira(row.amount)}
            />
          ))
        )
      ) : (
        <p className="muted">Account watch is off.</p>
      )}
      {note ? <p className="notice">{note}</p> : null}
      {cash.brought ? (
        <>
          <div className="grid stats three">
            <article className="card">
              <span>Left without this book</span>
              <strong className="alert-text">{nairaFull(cash.leftWithoutBookNaira)}</strong>
            </article>
            <article className="card">
              <span>Left after a no</span>
              <strong>{nairaFull(cash.leftAfterNoNaira)}</strong>
            </article>
            <article className="card">
              <span>Not on the statement yet</span>
              <strong>{nairaFull(cash.releasedNotSeenNaira)}</strong>
            </article>
          </div>
          {cash.byAccount.map((row) => (
            <p key={row.account} className="muted">
              Account {row.account}: {nairaFull(row.outNaira)} went out, {nairaFull(row.unseenNaira)} of it matches no bill.
            </p>
          ))}
          {cash.unseen.slice(0, 8).map((line) => (
            <Scan key={line.id} mark="Out" tone="bad" name={line.narration || line.account || "No name"} amount={naira(line.amount)} />
          ))}
          {cash.afterNo.slice(0, 8).map((match) => (
            <Scan key={match.lineId} mark="Out" tone="bad" name={match.billId} amount="Not released" />
          ))}
          {cash.untiedCount > 0 ? <p className="muted">{cash.untiedCount} debit{cash.untiedCount === 1 ? "" : "s"} had no account this book knows. They were not called a loss.</p> : null}
          {cash.unresolvedCount > 0 ? <p className="muted">{cash.unresolvedCount} debit{cash.unresolvedCount === 1 ? "" : "s"} fit more than one bill, or the date was too far. They were not called a loss.</p> : null}
        </>
      ) : (
        <p className="muted">No statement yet. Nothing on this screen is a bank balance.</p>
      )}
      {canBring ? (
        <>
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = parseStatement(statement);
            if ("error" in parsed) {
              setNote(parsed.error);
              return;
            }
            onChange({ ...ledger, bankLines: [...(ledger.bankLines ?? []), ...parsed.ok], look: true }, "The statement is on the book. It is what was pasted, not a live connection.");
            setStatement("");
            setNote(null);
          }}
        >
          <span>Paste the statement</span>
          <textarea className="counter" value={statement} onChange={(event) => setStatement(event.target.value)} placeholder={"Date, Debit, Credit, Account, Narration, Balance\n15/11/2026, 1500000, , 0123456789, Diesel, 8500000"} aria-label="Bank statement" />
          <button type="submit" className="primary">Bring in the statement</button>
        </form>
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            fileRef.current?.click();
          }}
        >
          <span>Excel, Sage, or QuickBooks</span>
          <p className="muted">Bring in the file the bank or the accounts program already gave you. Excel, Sage, QuickBooks, or a bank file. It is the export, not a hold on the account. A line that is not whole naira is refused, not rounded.</p>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.txt,.xlsx,.ofx,.qbo,.qfx,.iif"
            aria-label="Excel, Sage, or QuickBooks file"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void file.arrayBuffer().then(async (buffer) => {
                const brought = await readBooks(file.name, new Uint8Array(buffer));
                if ("error" in brought) {
                  setNote(brought.error);
                  return;
                }
                if (brought.ok.kind === "orders") {
                  onChange({ ...ledger, orders: [...(ledger.orders ?? []), ...brought.ok.orders] }, "The order list is on the book. A live bill has to match an order exactly.");
                } else {
                  onChange({ ...ledger, bankLines: [...(ledger.bankLines ?? []), ...brought.ok.bank], look: true }, "The file is on the book. It is the export, not a hold on the account.");
                }
                setNote(null);
              });
            }}
          />
          <button type="submit" className="primary">Bring in the file</button>
        </form>
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            if (feed?.linked) {
              void fetch("/api/bank", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "pull" }) })
                .then(async (saved) => {
                  const body = (await saved.json()) as { error?: string; lines?: BankLine[] };
                  if (!saved.ok || !body.lines) {
                    setNote(body.error || "The bank did not answer. Nothing was saved.");
                    return;
                  }
                  onChange({ ...ledger, bankLines: [...(ledger.bankLines ?? []), ...body.lines], look: true }, "This list was pulled from the linked account just now. It is not a hold. The bank can still pay outside it.");
                  setNote(null);
                })
                .catch(() => setNote("The bank did not answer. Nothing was saved."));
              return;
            }
            void fetch("/api/bank", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ action: "link", email: bankMail, code: bankCode }),
            })
              .then(async (saved) => {
                const body = (await saved.json()) as { error?: string; url?: string };
                if (!saved.ok || !body.url) {
                  setNote(body.error || "The bank did not open.");
                  return;
                }
                window.location.href = body.url;
              })
              .catch(() => setNote("The bank did not open."));
          }}
        >
          <span>The live account</span>
          {feed?.ready && feed.linked ? (
            <p className="muted">Account {feed.account || "linked"}. A pull is the bank's list at this moment. It does not stop a payment. The bank can still pay from its own app.</p>
          ) : feed?.ready ? (
            <p className="muted">The owner links the account once, with the six numbers. After that, finance can pull the list. It is not a hold on the account.</p>
          ) : (
            <p className="muted">The live bank is not connected on this server yet. The file above is the way in until then. Set MONO_SECRET_KEY on the host, from a Mono account, then link.</p>
          )}
          {feed?.ready && !feed.linked && ledger.role === "chairman" ? (
            <>
              <input className="counter" value={bankMail} onChange={(event) => setBankMail(event.target.value)} placeholder="Email the bank knows" aria-label="Email the bank knows" inputMode="email" />
              <input className="counter" value={bankCode} onChange={(event) => setBankCode(event.target.value)} placeholder="Six numbers from your phone" aria-label="Six numbers to link the bank" inputMode="numeric" autoComplete="one-time-code" />
            </>
          ) : null}
          {feed?.ready && (feed.linked || ledger.role === "chairman") ? (
            <button type="submit" className="primary">{feed.linked ? "Pull the account" : "Link the account"}</button>
          ) : null}
        </form>
        </>
      ) : (
        <p className="muted">Only finance or the owner can bring a statement in.</p>
      )}
      {canBring ? (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = parseOrders(orders);
            if ("error" in parsed) {
              setNote(parsed.error);
              return;
            }
            onChange({ ...ledger, orders: [...(ledger.orders ?? []), ...parsed.ok] }, "The order list is on the book. A live bill has to match an order exactly.");
            setOrders("");
            setNote(null);
          }}
        >
          <span>Paste the order list</span>
          <textarea className="counter" value={orders} onChange={(event) => setOrders(event.target.value)} placeholder={"PO, Amount, Account\nPO-100, 1500000, 0123456789"} aria-label="Order list" />
          <p className="muted">This is the list from the system that already holds the orders. A live bill then has to carry that order number and that naira. A close amount is not a match.</p>
          <button type="submit" className="primary">Bring in the orders</button>
        </form>
      ) : null}
      <article className="card">
        <h3>Payment file</h3>
        <p className="muted">
          This is the file a bank uploads. It is for today. It is {code}. It contains only a released bill in {code} whose account fits unchanged. The seal is {seal ? seal.slice(0, 16) : "…"}. {sealForText(ledger, code)} A debit that leaves without this file, a pass, or a standing order holds the book on the next paste.
        </p>
        {codes.length > 1 ? (
          <select value={code} onChange={(event) => setWhich(event.target.value as PayCurrency)} aria-label="Currency of this file">
            {codes.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        ) : null}
        {pain.leftOut.length > 0 ? <p className="muted">Left out: {pain.leftOut.join(" ")}</p> : null}
        <textarea className="counter" readOnly value={pain.xml} aria-label="Payment file" />
        {ledger.role === "chairman" || (ledger.role === "finance" && ledger.deputySeal) ? (
          <button type="button" className="primary" onClick={() => onChange({ ...ledger, issue: true, issueCurrency: code }, `The ${code} file is sealed.`)}>
            Seal this {code} file
          </button>
        ) : null}
        <button
          type="button"
          className="primary"
          onClick={() => {
            void navigator.clipboard.writeText(pain.xml).then(
              () => setNote(`The payment file is copied. Its seal starts ${seal.slice(0, 16)}. Upload this file, and no other.`),
              () => setNote("The copy failed. Select the payment file and copy it yourself."),
            );
          }}
        >
          Copy the payment file
        </button>
        <textarea className="counter" value={handed} onChange={(event) => setHanded(event.target.value)} placeholder="Paste the file that will be uploaded" aria-label="File to check" />
        <button
          type="button"
          onClick={() => {
            void sealText(handed.replace(/\r\n/g, "\n")).then(setHandedSeal);
          }}
        >
          Check the seal
        </button>
        {handedSeal ? (
          <p className={handedSeal === seal ? "muted" : "block-note"}>
            {handedSeal === seal ? "This is the file. The seal matches." : "This is not the file. A naira was changed or a line was added."}
          </p>
        ) : null}
      </article>
      <article className="card">
        <h3>File for the bank</h3>
        <p className="muted">{waiting.length === 0 ? "No released bill is waiting on a statement." : `${waiting.length} released ${waiting.length === 1 ? "bill is" : "bills are"} not on the statement yet. A row without 10 digits cannot be paid from this file.`}</p>
        <textarea className="counter" readOnly value={file} aria-label="File for the bank" />
        <button type="button" className="primary" onClick={() => void copyFile()}>Copy the file</button>
      </article>
      <p className="muted">Seen uses the matched bills. {seen.size} released {seen.size === 1 ? "bill is" : "bills are"} already on the statement.</p>
    </>
  );
}

function Lock({ ledger, company, onFreeze }: { ledger: Ledger; company: string; onFreeze: (on: boolean) => void }) {
  return (
    <>
      <p className="muted">The payment freeze stops Oasward from releasing payments, in the bill book and, when the company-records freeze is available, in the company records too. Open the freeze to see exactly what it can stop right now. A payment already sent to the bank is not called back, and a payment made outside Oasward (the bank app, a branch, a standing order) is not stopped. Only the owner can turn it on or off, with a fresh six-number check. The next statement you paste holds everything here until you file what the bank said.</p>
      {ledger.role === "chairman" ? (
        <FreezeControl compact frozen={Boolean(ledger.frozen)} company={company} onFreeze={onFreeze} />
      ) : (
        <p className="muted">Only the owner can freeze or lift payments.</p>
      )}
    </>
  );
}
