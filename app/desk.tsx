"use client";

import { FreezeControl } from "./freeze";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type InputHTMLAttributes } from "react";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { within } from "@/lib/within";
import { scrollMemory } from "@/lib/scrollmemory";
import { LegalLinks } from "./legal";
import { BankPanel, Centre } from "./centre";
import { RecoveryPanel } from "./recovery-panel";
import { SetupQr } from "./setup-qr";
import { RegistryPanel } from "./registry-panel";
import { CeoCodePanel } from "./ceo-code-panel";
import { OwnerAccessPanel } from "./owner-access-panel";
import {
  DEPARTMENTS,
  HISTORY,
  INDUSTRIES,
  LAWS,
  LINES_BY_SIZE,
  sectorNote,
  OFFICERS,
  ROLLOUT,
  SAMPLE_GONE,
  listedPayments,
  listedVendors,
  bandLabel,
  addKin,
  authorChange,
  chainFor,
  confirmBlock,
  COUNTERS,
  flagsFor,
  familyLines,
  goodsLine,
  industryById,
  isOfficer,
  countFault,
  maskAccount,
  morningRows,
  naira,
  nairaFull,
  onThisStep,
  ownerOnly,
  paymentById,
  releaseBlock,
  roleById,
  rolloutNow,
  sameGoods,
  setIndustry,
  setRollout,
  statusOf,
  todayStamp,
  totals,
  bindCompany,
  vendorById,
  vendorSignals,
  departmentOf,
  type Department,
  type Ledger,
  type Payment,
  type Vendor,
} from "@/lib/ledger";
import { BILLING, CUSTOMERS, MOVES, NOT_A_CUT, PROMISE, SCALE, VOLUME, offerLine, type Billing, type Customer, type Volume } from "@/lib/offer";
import { validPin } from "@/lib/devicelock";
import { clearYard, deviceState, hasUnsent, isUnlocked, loadYard, lockYard, saveYard, setPin, syncOutbox, unlock, type CompanyDraft, type SyncOutcome, type YardCompany } from "@/lib/yard";
import { Decide } from "./decide";
import { Dock, Home, MoreView } from "./home";
import { billCounts, billLine } from "@/lib/billstatus";

/** The four places on the owner's bottom bar. On these the bar is the navigation, so no extra Back is drawn. */
const TAB_VIEWS: readonly string[] = ["home", "decide", "holds", "more"];

/** useLayoutEffect in the browser; useEffect on the server, where there is no layout. */
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const DOOR_NAMES = [
  { id: "owner", name: "The owner", hasCode: true },
  { id: "amaka", name: "Finance", hasCode: true },
  { id: "chinedu", name: "Procurement", hasCode: true },
  { id: "tunde", name: "Site", hasCode: true },
  { id: "ibrahim", name: "Gate counter", hasCode: true },
  { id: "fatima", name: "Second counter", hasCode: true },
  { id: "witness", name: "A witness", hasCode: true },
];

type View = "home" | "decide" | "more" | "centre" | "today" | "departments" | "desk" | "channel" | "holds" | "vendors" | "record" | "offer" | "yard" | "bank";
type Filter = "open" | "hard" | "proof" | "owner" | "ready" | "decided";

function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="pw">
      <input {...props} type={shown ? "text" : "password"} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      <button type="button" className="eye" aria-label={shown ? "Hide what I typed" : "Show what I typed"} aria-pressed={shown} onClick={() => setShown(!shown)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
          {shown ? null : <path d="M4 4l16 16" />}
        </svg>
      </button>
    </span>
  );
}

export default function Desk({ startReady = false }: { startReady?: boolean } = {}) {
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [person, setPerson] = useState<{ id: string; name: string; role?: string } | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string; hasCode?: boolean; role?: string; added?: boolean }[]>(DOOR_NAMES);
  const [needsOwnerCode, setNeedsOwnerCode] = useState(false);
  const [intro, setIntro] = useState(true);
  const claiming = useRef(false);
  const [copied, setCopied] = useState("");
  const [seatWho, setSeatWho] = useState("amaka");
  const [seatCode, setSeatCode] = useState("");
  const [addName, setAddName] = useState("");
  const [addRole, setAddRole] = useState("finance");
  const [seatUse, setSeatUse] = useState({ used: 7, included: 60 });
  const [doorList, setDoorList] = useState<{ id: string; name: string }[]>([]);
  const [doorCompany, setDoorCompany] = useState("home");
  const [setupKey, setSetupKey] = useState("");
  const [who, setWho] = useState("owner");
  const [code, setCode] = useState("");
  const [second, setSecond] = useState("");
  const [step, setStep] = useState<"code" | "factor" | "setup" | "face" | "face-setup" | "recover">("code");
  // One sign-in request at a time. A double tap used to send two, and the second waited behind the first.
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  async function once(job: () => Promise<unknown>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    try {
      await job();
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }
  const [setup, setSetup] = useState<{ secret: string; backups: string[] } | null>(null);
  const [house, setHouse] = useState(true);
  const [spare, setSpare] = useState("");
  const [nextCode, setNextCode] = useState("");
  const [recKey, setRecKey] = useState("");
  const [ready, setReady] = useState(startReady);
  const [pinReady, setPinReady] = useState(false);
  const [enrol, setEnrol] = useState("");
  const [locked, setLocked] = useState(false);
  const [pin, setPinText] = useState("");
  const [pinAgain, setPinAgain] = useState("");
  const [pinMessage, setPinMessage] = useState<string | null>(null);
  const [view, setView] = useState<View>("today");
  // The phone's own Back steps through the screens of the desk instead of leaving the app. The screen is kept in the address after the #.
  const [trail, setTrail] = useState(0);
  const shownView = useRef<View>("today");
  useEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    if (typeof window !== "undefined" && window.location.hash !== `#${view}`) {
      window.history.pushState(null, "", `#${view}`);
      setTrail((count) => count + 1);
    }
  }, [view]);
  useEffect(() => {
    const known: View[] = ["home", "decide", "more", "centre", "today", "departments", "desk", "channel", "holds", "vendors", "record", "offer", "yard", "bank"];
    const onPop = () => {
      const wanted = window.location.hash.replace("#", "") as View;
      const next: View = known.includes(wanted) ? wanted : "today";
      shownView.current = next;
      setTrail((count) => Math.max(0, count - 1));
      setView(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const [filter, setFilter] = useState<Filter>("open");
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [counter, setCounter] = useState("");
  const [countQty, setCountQty] = useState("");
  const [ticketNo, setTicketNo] = useState("");
  const [note, setNote] = useState("");
  const [kinVendor, setKinVendor] = useState("brightmop");
  const [kinText, setKinText] = useState("");
  const [buyer, setBuyer] = useState<Customer>("oil");
  const [sites, setSites] = useState(1);
  const [companies, setCompanies] = useState(1);
  const [volume, setVolume] = useState<Volume>("over");
  const [billing, setBilling] = useState<Billing>("year");
  const [offline, setOffline] = useState(false);
  const [companyName, setCompanyName] = useState("");
  const [ownBills, setOwnBills] = useState(0);
  const [live, setLive] = useState(false);
  const [tour, setTour] = useState(false);
  const [trade, setTrade] = useState("oil");
  const [startLine, setStartLine] = useState(50_000_000);
  const [watchOn, setWatchOn] = useState(true);
  const [booksTick, setBooksTick] = useState(0);
  const [yardName, setYardName] = useState("");
  const [starting, setStarting] = useState(false);
  const [billVendor, setBillVendor] = useState("");
  const [billAmount, setBillAmount] = useState("");
  const [billCurrency, setBillCurrency] = useState("NGN");
  const [billPurpose, setBillPurpose] = useState("");
  const [billBy, setBillBy] = useState("");
  const [billInvoice, setBillInvoice] = useState("");
  const [billQty, setBillQty] = useState("");
  const [billAccountName, setBillAccountName] = useState("");
  const [billAccount, setBillAccount] = useState("");
  const [billSite, setBillSite] = useState("Yard");
  const [seatNames, setSeatNames] = useState<Record<string, string>>({});

  // Each tab keeps its own place. The offset is set before the browser paints, so a tab is never shown at another tab's offset
  // and then jumped (the old code scrolled to the top after paint). The browser's own restoration is off: the desk owns it.
  const scrollMem = useRef(scrollMemory());
  const scrolledView = useRef<View>(view);
  useEffect(() => {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    const onScroll = () => scrollMem.current.leave(scrolledView.current, window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useIsoLayoutEffect(() => {
    if (scrolledView.current === view) return;
    scrolledView.current = view;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, scrollMem.current.enter(view, max));
  }, [view]);

  useEffect(() => {
    setNotice(null);
    if (step === "factor" || step === "face-setup" || step === "face") {
      void import("@simplewebauthn/browser");
    }
  }, [step]);

  useEffect(() => {
    void (async () => {
      // Coming back to this screen inside the app (Back, Home) mounts the desk again. If the PIN was already entered, the key is still in
      // memory: carry on. Asking again here was the "enter your password again" after pressing Back.
      const alreadyOpen = isUnlocked();
      if (!alreadyOpen && (await deviceState()) === "locked") {
        setLocked(true);
        return;
      }
      if (alreadyOpen) setPinReady(true);
      const saved = await loadYard();
      if (saved?.ledger && saved.person) {
        rememberCompany(saved.company);
        if (saved.people?.length) setPeople(saved.people);
        setPerson(saved.person);
        setLedger(saved.ledger);
        setOffline(typeof navigator !== "undefined" && !navigator.onLine);
        setView(saved.person.role === "chairman" ? "home" : saved.person.role === "witness" ? "record" : "holds");
      }
      await openDesk().catch(() => undefined);
      setReady(true);
    })();
  }, []);

  async function unlockDevice(event: FormEvent) {
    event.preventDefault();
    setPinMessage(null);
    const result = await unlock(pin);
    if (!result.ok) {
      setPinMessage(result.waitSeconds > 0 ? `Wrong PIN. Wait ${result.waitSeconds} seconds before the next try.` : "Wrong PIN.");
      setPinText("");
      return;
    }
    setPinText("");
    setLocked(false);
    setPinReady(true);
    await openDesk();
  }

  async function forgetDevice() {
    if (!window.confirm("This clears the copy kept on this device. Anything made without signal that has not reached the server is lost. Clear it?")) return;
    await clearYard();
    setPinText("");
    setPinMessage(null);
    setLocked(false);
    setPinReady(false);
    await openDesk();
  }

  async function choosePin(event: FormEvent) {
    event.preventDefault();
    if (!validPin(pin)) {
      setPinMessage("Use six to twelve digits.");
      return;
    }
    if (pin !== pinAgain) {
      setPinMessage("The two PINs are not the same.");
      return;
    }
    try {
      await setPin(pin);
    } catch (error) {
      setPinMessage(error instanceof Error ? error.message : "The PIN could not be set.");
      return;
    }
    setPinText("");
    setPinAgain("");
    setPinMessage(null);
    setPinReady(true);
    await openDesk();
  }

  function rememberCompany(company: YardCompany | null | undefined) {
    if (!company) return;
    bindCompany(company);
    if (company.name && company.name !== "Bonny Reach Energy") setCompanyName(company.name);
    else if (company.live) setCompanyName(company.name || "");
    setOwnBills(company.payments?.length || company.ownBills || 0);
    setLive(company.live === true);
    if (company.live) setTour(false);
    setBooksTick((n) => n + 1);
  }

  function withDraft(company: YardCompany | null, body: CompanyDraft): YardCompany {
    const next: YardCompany = {
      name: body.name || company?.name,
      seats: { ...(company?.seats || {}), ...(body.seats || {}) },
      vendors: [...(company?.vendors || [])],
      payments: [...(company?.payments || [])],
      live: company?.live === true || body.live === true,
    };
    if (body.bill) {
      const id = (globalThis.crypto?.randomUUID?.() || String(Date.now())).replace(/-/g, "").slice(0, 8);
      const vendor: Vendor = {
        id: `co-${id}`,
        name: body.bill.vendorName,
        cac: "Not on file",
        tin: "Not on file",
        tinValid: false,
        incorporated: "Not on file",
        firstPaid: todayStamp(),
        shelf: false,
        bank: "Not on file",
        accountName: body.bill.vendorName,
        accountNumber: `co${id}`,
        directors: "Not on file",
        historicalPaid: 0,
      };
      next.vendors = [...(next.vendors || []), vendor];
      next.payments = [
        ...(next.payments || []),
        {
          id: `bill-${id}`,
          vendorId: vendor.id,
          amount: body.bill.amount,
          purpose: body.bill.purpose,
          requestedBy: body.bill.requestedBy,
          site: body.bill.site || "Yard",
          po: null,
          poAmount: null,
          invoice: body.bill.invoice,
          needsField: true,
          splitGroup: null,
          date: todayStamp(),
          ...(body.bill.qty ? { qty: body.bill.qty } : {}),
        },
      ];
    }
    next.ownBills = next.payments?.length || 0;
    return next;
  }

  function applyNames(body: CompanyDraft) {
    if (!body.seats) return;
    const seats = body.seats;
    setPeople((list) => list.map((item) => (seats[item.id] ? { ...item, name: seats[item.id] } : item)));
    setPerson((current) => (current && seats[current.id] ? { ...current, name: seats[current.id] } : current));
  }

  async function flushCompany(saved: Awaited<ReturnType<typeof loadYard>>) {
    const pending = saved?.pendingCompany ?? [];
    if (!saved || pending.length === 0) return saved;
    const left: CompanyDraft[] = [];
    let company = saved.company;
    for (let i = 0; i < pending.length; i++) {
      try {
        const res = await fetch("/api/company", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(pending[i]),
          signal: within(8000),
        });
        if (!res.ok) {
          left.push(...pending.slice(i));
          break;
        }
        const data = await res.json().catch(() => ({}));
        if (data.company) company = data.company;
      } catch {
        left.push(...pending.slice(i));
        break;
      }
    }
    const next = { ...saved, company, pendingCompany: left };
    await saveYard(next);
    if (company) rememberCompany(company);
    return next;
  }

  async function openDesk() {
    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("offline");
      // A company's own sign-in link carries its id, so its chief executive lands on that company's door.
      const linked = typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("company") ?? "");
      const doorResPromise = fetch(linked ? `/api/enter?company=${encodeURIComponent(linked)}` : "/api/enter", { signal: within(20000) });
      const bookResPromise = fetch("/api/ledger", { signal: within(20000) }).catch(() => null);
      const doorRes = await doorResPromise;
      if (!doorRes.ok) throw new Error("door");
      const door = await doorRes.json();
      setPeople(door.people ?? []);
      if (Array.isArray(door.companies)) setDoorList(door.companies);
      if (typeof door.companyId === "string") setDoorCompany(door.companyId);
      if (door.seats && typeof door.seats.used === "number" && typeof door.seats.included === "number") setSeatUse(door.seats);
      setNeedsOwnerCode(Boolean(door.needsOwnerCode));
      rememberCompany(door.company);
      if (!door.person) {
        const saved = await loadYard();
        if (saved?.outbox.length) await flushOutbox(saved);
        setReady(true);
        return;
      }
      const saved = await loadYard();
      const flushed = saved?.pendingCompany?.length ? await flushCompany(saved) : saved;
      const synced = flushed?.outbox.length ? await flushOutbox(flushed) : null;
      if (synced && synced.left.length > 0) {
        // Some changes have not reached the server. Keep showing them, so nobody thinks they were lost.
        const kept = await loadYard();
        if (kept?.ledger) {
          setPerson(door.person);
          setLedger(kept.ledger);
          rememberCompany(kept.company);
          setOffline(true);
          setNotice(`${synced.left.length === 1 ? "One change is" : `${synced.left.length} changes are`} still on this device and has not reached the server. It will be sent when the connection is good. Do not release a bill until it has.`);
          setView(door.person.role === "chairman" ? "today" : door.person.role === "witness" ? "record" : "holds");
          setReady(true);
          return;
        }
      }
      const bookRes = await bookResPromise;
      if (!bookRes) throw new Error("book");
      const book = await bookRes.json();
      if (!bookRes.ok) throw new Error(book.error || "book");
      setPerson(door.person);
      setLedger(book.ledger);
      rememberCompany(book.company);
      setOffline(false);
      setView(door.person.role === "chairman" ? "home" : door.person.role === "witness" ? "record" : "holds");
      const kept = await loadYard();
      const pending = kept?.pendingCompany ?? [];
      await saveYard({
        ledger: book.ledger,
        person: door.person,
        people: door.people ?? [],
        company: pending.length ? (kept?.company ?? book.company ?? null) : (book.company ?? door.company ?? null),
        outbox: [],
        pendingCompany: pending,
      });
      setReady(true);
    } catch {
      const saved = await loadYard();
      if (saved?.ledger && saved.person) {
        rememberCompany(saved.company);
        if (saved.people?.length) setPeople(saved.people);
        setPerson(saved.person);
        setLedger(saved.ledger);
        setOffline(true);
        setNotice("No internet. This yard is using the copy saved on this device. It will sync when the signal is back.");
        setView(saved.person.role === "chairman" ? "today" : saved.person.role === "witness" ? "record" : "holds");
      } else if (people.length === 0) {
        setNotice(`Open ${BRAND} once while you have signal. After that this yard works with no internet.`);
      } else {
        setNotice("The signal is slow. The form is here. It will send when the signal answers.");
      }
      setReady(true);
    }
  }

  async function flushOutbox(saved: Awaited<ReturnType<typeof loadYard>>): Promise<SyncOutcome<Ledger>> {
    if (!saved?.outbox.length) return { left: [], refused: 0, reason: null, signedOut: false, sent: 0 };
    const outcome = await syncOutbox(saved.outbox, async (next) => {
      const res = await fetch("/api/ledger", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      if (res.ok) return { ok: true };
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, status: res.status, error: data.error };
    });
    await saveYard({ ...saved, outbox: outcome.left });
    if (outcome.refused > 0) {
      const many = outcome.refused === 1 ? "A change" : `${outcome.refused} changes`;
      setNotice(`${many} made without signal did not go through. ${outcome.reason ?? ""} Look at the bill again and redo it.`.replace("  ", " "));
    }
    return outcome;
  }

  async function update(next: Ledger, message: string) {
    const applyHere = async (why: string) => {
      if (!ledger || !person) return;
      const result = authorChange(ledger, next, ledger.role, todayStamp(), person.name);
      if ("error" in result) {
        setNotice(result.error);
        return;
      }
      setLedger(result.ok);
      setOffline(true);
      setNotice(`${message} Saved on this device. ${why}`);
      setReason("");
      const cached = await loadYard();
      const kept = await saveYard({
        ledger: result.ok,
        person,
        people,
        company: cached?.company ?? null,
        outbox: [...(cached?.outbox ?? []), result.ok],
        pendingCompany: cached?.pendingCompany ?? [],
      });
      if (!kept) setNotice("This change could not be kept on the device. Do not rely on it until you are back online.");
    };
    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await applyHere("It will sync when the signal is back.");
        return;
      }
      const res = await fetch("/api/ledger", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error ?? "The record refused that.");
        return;
      }
      setLedger(data.ledger);
      if (data.company) rememberCompany(data.company);
      setOffline(false);
      setNotice(message);
      setReason("");
      const cached = await loadYard();
      await saveYard({ ledger: data.ledger, person: person!, people, company: data.company ?? cached?.company ?? null, outbox: [], pendingCompany: cached?.pendingCompany ?? [] });
    } catch {
      await applyHere("It will sync when the signal is back.");
    }
  }

  const figures = useMemo(() => (ledger ? totals(ledger) : null), [ledger, booksTick]);

  // Called only after the server confirmed the change (with the owner's fresh six numbers) and wrote every store that holds the freeze.
  // Nothing is queued for later and nothing is shown as changed before then.
  function freeze(on: boolean) {
    if (!ledger) return;
    setLedger({ ...ledger, frozen: on });
    setNotice(on ? "Payment freeze is on. Oasward will not release a payment until you lift it." : "The freeze is lifted.");
  }

  function setLine(line: number) {
    if (!ledger) return;
    const blocked = ownerOnly(ledger.role);
    if (blocked) {
      setNotice(blocked);
      return;
    }
    const stamp = todayStamp();
    update(
      {
        ...ledger,
        line,
        audit: [
          {
            id: `line-${stamp}-${line}`,
            at: stamp,
            actor: "Chairman",
            text: `Chairman line set at ${nairaFull(line)}.`,
            tone: "ok",
          },
          ...ledger.audit,
        ],
      },
      `Chairman line is now ${nairaFull(line)}.`,
    );
  }

  function release(id: string, why?: string) {
    if (!ledger) return;
    const note = (why ?? reason).trim();
    const payment = paymentById(id);
    const block = releaseBlock(payment, ledger);
    if (block) {
      setNotice(block);
      return;
    }
    const hard = flagsFor(payment, ledger).some((flag) => flag.severity === "hard");
    if (hard && note.length < 20) {
      setNotice("Write why this hard stop is being overridden. At least 20 characters. It stays in the record.");
      return;
    }
    const stamp = todayStamp();
    const actor = roleById(ledger.role).label;
    update(
      {
        ...ledger,
        released: {
          ...ledger.released,
          [id]: { at: stamp, by: ledger.role, override: hard, reason: note },
        },
        audit: [
          {
            id: `rel-${id}-${stamp}`,
            at: stamp,
            actor,
            text: hard
              ? `${actor} overrode the hard stop on ${id}. ${note}`
              : `${actor} released ${id}.`,
            tone: hard ? "alert" : "ok",
          },
          ...ledger.audit,
        ],
      },
      hard ? `${id} released. The override is in the record.` : `${id} released.`,
    );
  }

  function refuse(id: string, why?: string) {
    if (!ledger) return;
    const note = (why ?? reason).trim();
    const payment = paymentById(id);
    if (ledger.released[id] || ledger.rejected[id]) {
      setNotice("Already decided.");
      return;
    }
    if (ledger.role !== "chairman" && ledger.role !== "finance") {
      setNotice("Only finance or the chairman can refuse a payment.");
      return;
    }
    const stamp = todayStamp();
    const actor = roleById(ledger.role).label;
    update(
      {
        ...ledger,
        rejected: {
          ...ledger.rejected,
          [id]: { at: stamp, by: ledger.role, override: false, reason: note },
        },
        audit: [
          {
            id: `ref-${id}-${stamp}`,
            at: stamp,
            actor,
            text: `${actor} refused ${id} · ${payment.purpose}. ${note || "No reason written."}`,
            tone: "alert",
          },
          ...ledger.audit,
        ],
      },
      `${id} refused.`,
    );
  }

  function confirm(id: string) {
    if (!ledger) return;
    const payment = paymentById(id);
    const block = confirmBlock(payment, ledger);
    if (block) {
      setNotice(block);
      return;
    }
    // A gate counter always files under their own sign-in. Nobody types a name for them.
    const qty = Number(countQty);
    if (live && (!Number.isInteger(qty) || qty <= 0)) {
      setNotice("Type how many you counted. The invoice number is not on this screen.");
      return;
    }
    const by = ledger.role === "counter" ? (person?.name ?? "") : counter.trim();
    if (!COUNTERS.some((item) => item.name === by)) {
      setNotice("Choose a person from the owner's list. A typed name is not a count.");
      return;
    }
    const stamp = todayStamp();
    const trial = { ...ledger, proofs: { ...ledger.proofs, [id]: { at: stamp, by, enteredBy: ledger.role, ...(qty ? { qty } : {}) } } };
    const fault = countFault(payment, trial);
    update(
      {
        ...ledger,
        proofs: { ...ledger.proofs, [id]: { at: stamp, by, enteredBy: ledger.role, ...(qty ? { qty } : {}) } },
        audit: [
          {
            id: `proof-${id}-${stamp}`,
            at: stamp,
            actor: roleById(ledger.role).label,
            text: fault
              ? `${by} was entered on ${id}. ${fault}`
              : `${by} counted ${id} at ${payment.site}. Entered by ${roleById(ledger.role).label}.`,
            tone: fault ? "alert" : "ok",
          },
          ...ledger.audit,
        ],
      },
      fault ? `${id} filed. ${fault}` : `${id} counted at ${payment.site}. The money still follows the chain.`,
    );
    setCounter("");
    setCountQty("");
  }

  function fileTicket(id: string) {
    if (!ledger) return;
    const typed = ticketNo.trim();
    if (typed.length < 4) {
      setNotice("Write the gate ticket. Four characters at least.");
      return;
    }
    update(
      { ...ledger, tickets: { ...(ledger.tickets ?? {}), [id]: { id: typed, by: person?.name ?? "" } } },
      "The gate ticket is filed. This program does not see the yard.",
    );
    setTicketNo("");
  }

  function moveIndustry(id: string) {
    if (!ledger) return;
    const result = setIndustry(ledger, id);
    if ("error" in result) {
      setNotice(result.error);
      return;
    }
    const industry = INDUSTRIES.find((item) => item.id === id);
    update(result.ok, industry ? industry.name : "Industry set.");
  }

  function moveRollout(step: number) {
    if (!ledger) return;
    const result = setRollout(ledger, step);
    if ("error" in result) {
      setNotice(result.error);
      return;
    }
    update(result.ok, ROLLOUT[step].line);
  }

  function freezeFamily() {
    if (!ledger) return;
    const result = addKin(ledger, kinVendor, kinText);
    if ("error" in result) {
      setNotice(result.error);
      return;
    }
    const stamp = todayStamp();
    const name = vendorById(kinVendor).name;
    update(
      {
        ...result.ok,
        audit: [
          {
            id: `kin-${stamp}-${kinVendor}`,
            at: stamp,
            actor: "Chairman",
            text: `Family list: ${name}. ${kinText.trim()}`,
            tone: "alert",
          },
          ...result.ok.audit,
        ],
      },
      `${name} is on the family list. The bills stay red.`,
    );
    setKinText("");
  }

  function speak() {
    if (!ledger) return;
    const body = note.trim();
    if (body.length < 12) {
      setNotice("Write what you saw. A short note is not a record.");
      return;
    }
    const stamp = todayStamp();
    const receipt = `WR-${String(1000 + ledger.reports.length).padStart(4, "0")}`;
    update(
      {
        ...ledger,
        reports: [{ id: `rep-${receipt}`, at: stamp, body, receipt }, ...ledger.reports],
        audit: [
          {
            id: `wit-${receipt}`,
            at: stamp,
            actor: `Witness ${receipt}`,
            text: `Note filed. No name was stored.`,
            tone: "alert",
          },
          ...ledger.audit,
        ],
      },
      `Filed. Your receipt is ${receipt}. Only the chairman can read the note.`,
    );
    setNote("");
  }

  async function reset() {
    const res = await fetch("/api/ledger", { method: "PUT" });
    const data = await res.json();
    if (!res.ok) {
      setNotice(data.error ?? "The record refused that.");
      return;
    }
    setLedger(data.ledger);
    setNotice("Sample ledger restored.");
    setOpenId(null);
    setView("home");
  }

  async function claim(event: FormEvent) {
    event.preventDefault();
    if (claiming.current) return;
    claiming.current = true;
    try {
      await claimNow();
    } finally {
      claiming.current = false;
    }
  }

  async function claimNow() {
    const res = await fetch("/api/enter/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, setup: setupKey }),
    });
    const data = await res.json();
    if (!res.ok) {
      setNotice(data.error ?? "That code was refused.");
      return;
    }
    setCode("");
    setSetupKey("");
    setNeedsOwnerCode(false);
    setNotice(null);
    if (data.step === "setup") {
      setSetup({ secret: data.secret, backups: data.backups });
      setStep("setup");
      return;
    }
    setSetup(null);
    setStep("factor");
  }

  async function giveSeat() {
    const res = await fetch("/api/enter/seat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: seatWho, code: seatCode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setNotice(data.error ?? "That code was refused.");
      return;
    }
    setSeatCode("");
    const door = await fetch("/api/enter").then((response) => response.json());
    setPeople(door.people ?? []);
    if (door.seats && typeof door.seats.used === "number" && typeof door.seats.included === "number") setSeatUse(door.seats);
    setNotice("The code is set. It is not stored anywhere in the system.");
  }

  async function addPerson() {
    const name = addName.trim();
    if (name.length < 2) {
      setNotice("Write the person's name.");
      return;
    }
    const res = await fetch("/api/enter/people", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, role: addRole }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice(data.error ?? "That person was not added.");
      return;
    }
    setAddName("");
    if (data.person?.id) setSeatWho(data.person.id);
    const door = await fetch("/api/enter").then((response) => response.json());
    setPeople(door.people ?? []);
    if (door.seats && typeof door.seats.used === "number" && typeof door.seats.included === "number") setSeatUse(door.seats);
    setNotice(`${data.person?.name ?? name} is on the door as ${data.door ?? addRole}. Set a code, then tell them that door.`);
  }

  async function removePerson(id: string) {
    const res = await fetch("/api/enter/people", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice(data.error ?? "That person was not removed.");
      return;
    }
    const door = await fetch("/api/enter").then((response) => response.json());
    setPeople(door.people ?? []);
    if (door.seats && typeof door.seats.used === "number" && typeof door.seats.included === "number") setSeatUse(door.seats);
    setNotice("That person is off the door. The old sign-in no longer opens. The payment record stays.");
  }

  async function enter(event: FormEvent) {
    event.preventDefault();
    try {
      const res = await fetch("/api/enter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: who, code, company: doorCompany }),
        signal: within(8000),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error ?? "That code does not match that person.");
        return;
      }
      setCode("");
      setSecond("");
      setNotice(null);
      if (data.step === "in") {
        const bookRes = await fetch("/api/ledger", { signal: within(8000) });
        const book = await bookRes.json();
        if (!bookRes.ok || !book.ledger) {
          setNotice("The book did not open. Try again. Nothing was changed.");
          return;
        }
        setPerson(data.person);
        setLedger(book.ledger);
        setSetup(null);
        setStep("code");
        setView("holds");
        return;
      }
      if (data.step === "setup") {
        setSetup({ secret: data.secret, backups: data.backups });
        setStep("setup");
        return;
      }
      setSetup(null);
      setStep("factor");
    } catch {
      setNotice("The signal is slow. Try again. Nothing was changed.");
    }
  }

  async function finish(event: FormEvent) {
    event.preventDefault();
    try {
      const res = await fetch("/api/enter/factor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: second }),
        signal: within(8000),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error ?? "Those six numbers are wrong.");
        return;
      }
      if (data.step === "face" || data.step === "face-setup") {
        setStep(data.step);
        setNotice(typeof data.note === "string" ? data.note : null);
        return;
      }
      const bookRes = await fetch("/api/ledger", { signal: within(8000) });
      const book = await bookRes.json();
      if (!bookRes.ok || !book.ledger) {
        setNotice("The book did not open. Try again. Nothing was changed.");
        return;
      }
      setPerson(data.person);
      setLedger(book.ledger);
      setSecond("");
      setSetup(null);
      setStep("code");
      setNotice(null);
      setView(data.person.role === "chairman" ? "home" : data.person.role === "witness" ? "record" : "holds");
    } catch {
      setNotice("The signal is slow. Try again. Nothing was changed.");
    }
  }

  async function useFace() {
    const { startAuthentication, startRegistration } = await import("@simplewebauthn/browser");
    const opt = await fetch("/api/enter/face").then((res) => res.json());
    if (!opt.options) {
      setNotice(opt.error ?? "This device did not check your face or fingerprint.");
      return;
    }
    try {
      const response =
        opt.step === "face-setup" ? await startRegistration({ optionsJSON: opt.options }) : await startAuthentication({ optionsJSON: opt.options });
      const res = await fetch("/api/enter/face", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ response, home: house, proof: step === "face-setup" ? enrol : "" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error ?? "This device did not check your face or fingerprint.");
        return;
      }
      const book = await fetch("/api/ledger").then((response) => response.json());
      setPerson(data.person);
      setLedger(book.ledger);
      setNotice(null);
      setEnrol("");
      // The device is registered. If the spare code could not be confirmed as used up, say so where it cannot be missed.
      if (typeof data.notice === "string") window.alert(data.notice);
      setStep("code");
      setView(data.person.role === "chairman" ? "home" : "holds");
    } catch (caught) {
      const why = caught instanceof Error ? `${caught.name}: ${caught.message}`.slice(0, 140) : "unknown";
      setNotice(`This phone could not confirm a face or fingerprint (${why}). Use the registered device or the recovery route.`);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } catch {
        /* nothing more to try */
      }
      document.body.removeChild(area);
    }
    setCopied(label);
    window.setTimeout(() => setCopied((now) => (now === label ? "" : now)), 1800);
  }

  async function recover() {
    const { startAuthentication } = await import("@simplewebauthn/browser");
    const opt = await fetch("/api/enter/recover").then((res) => res.json());
    if (!opt.options) {
      setNotice(opt.error ?? "The company cannot open this seat.");
      return;
    }
    try {
      const response = await startAuthentication({ optionsJSON: opt.options });
      const res = await fetch("/api/enter/recover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ response, spare, nextCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.error ?? "The house device or the spare code was refused.");
        return;
      }
      setSetup({ secret: data.secret, backups: data.backups });
      setStep("setup");
      setSpare("");
      setNextCode("");
      setNotice("The stolen phone can no longer open the seat. Type the new key into a new phone, then the six numbers.");
    } catch {
      setNotice("The house device did not check your face or fingerprint.");
    }
  }

  async function recoveryStep(action: "start" | "complete") {
    const res = await fetch("/api/enter/recovery", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, key: recKey, nextCode }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      setNotice(data.error ?? "The server could not be reached.");
      return;
    }
    if (action === "start") {
      setNotice(`The recovery has started. The seat can be taken after ${new Date(data.readyAt).toLocaleString()}. The owner has been told and can cancel it.`);
      return;
    }
    setSetup({ secret: data.secret, backups: data.backups });
    setStep("setup");
    setRecKey("");
    setNextCode("");
    setNotice("Every old phone and device was removed. Type the new key into a new phone, then the six numbers.");
  }

  async function addAway() {
    const { startRegistration } = await import("@simplewebauthn/browser");
    const opt = await fetch("/api/enter/away");
    const data = await opt.json();
    if (!opt.ok) {
      setNotice(data.error ?? "Only the owner can add that device.");
      return;
    }
    try {
      const response = await startRegistration({ optionsJSON: data.options });
      const res = await fetch("/api/enter/away", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ response }),
      });
      const saved = await res.json();
      if (!res.ok) {
        setNotice(saved.error ?? "That device was refused.");
        return;
      }
      setNotice("The second place is registered. Keep it away from the house. Officers cannot add one.");
    } catch {
      setNotice("That device did not check your face or fingerprint.");
    }
  }

  async function fileOwnBill(event: FormEvent) {
    event.preventDefault();
    const amount = Number(billAmount.replace(/[^\d]/g, ""));
    const qty = Number(billQty.replace(/[^\d]/g, ""));
    try {
      const res = await fetch("/api/company", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          bill: {
            vendorName: billVendor.trim(),
            amount,
            purpose: billPurpose.trim(),
            invoice: billInvoice.trim(),
            site: billSite.trim() || "Yard",
            needsField: true,
            currency: billCurrency,
            ...(Number.isInteger(qty) && qty > 0 ? { qty } : {}),
            accountName: billAccountName.trim(),
            accountNumber: billAccount.trim(),
          },
        }),
        signal: within(8000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(data.error ?? "The bill was not filed.");
        return;
      }
      if (data.company) rememberCompany(data.company);
      setBillVendor("");
      setBillAmount("");
      setBillPurpose("");
      setBillInvoice("");
      setNotice("The bill is filed under your name. You cannot release your own request.");
    } catch {
      setNotice("No signal. The bill was not filed.");
    }
  }

  async function startCompany(event: FormEvent) {
    event.preventDefault();
    const name = yardName.trim();
    const finance = (seatNames.amaka || "").trim();
    const procurement = (seatNames.chinedu || "").trim();
    const counter = (seatNames.ibrahim || seatNames.fatima || "").trim();
    if (name.length < 2 || name === "Bonny Reach Energy") {
      setNotice("Write your company's name. Not the practice name.");
      return;
    }
    if (finance.length < 2 || procurement.length < 2 || counter.length < 2) {
      setNotice("Name finance, procurement, and at least one person who counts at the gate.");
      return;
    }
    const seats: Record<string, string> = {};
    for (const item of people) {
      const typed = (seatNames[item.id] || "").trim();
      if (typed) seats[item.id] = typed.slice(0, 60);
    }
    const body = { name, seats, live: true, industry: trade, line: startLine, watch: watchOn };
    if (starting) return;
    setStarting(true);
    setNotice("Opening your company. On a slow connection this can take up to a minute. Stay on this page.");
    try {
      const res = await fetch("/api/company", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: within(60000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(data.error ?? "The company was not opened.");
        return;
      }
      rememberCompany(data.company);
      applyNames({ seats });
      if (data.ledger) setLedger(data.ledger);
      setNotice(watchOn ? `${name} is open. Account watch is on. A line that does not belong is flagged, and you call the bank.` : `${name} is open.`);
      setView("home");
    } catch {
      if (typeof navigator !== "undefined" && navigator.onLine) {
        // The connection was slow, not gone. The company may well have opened on the server, so read it back.
        setNotice("The connection is slow. Checking whether your company opened…");
        window.setTimeout(() => window.location.reload(), 1500);
      } else {
        setNotice("No signal. Open the company when this phone is online. The practice book is not a company.");
      }
    } finally {
      setStarting(false);
    }
  }

  async function saveCompany(event: FormEvent) {
    event.preventDefault();
    const amount = Number(billAmount.replace(/[^\d]/g, ""));
    const seats: Record<string, string> = {};
    for (const item of people) {
      const typed = (seatNames[item.id] || "").trim();
      if (typed) seats[item.id] = typed.slice(0, 60);
    }
    const body: CompanyDraft = {};
    if (yardName.trim()) body.name = yardName.trim();
    if (Object.keys(seats).length) body.seats = seats;
    if (billVendor.trim()) {
      const qty = Number(billQty.replace(/[^\d]/g, ""));
      body.bill = {
        vendorName: billVendor.trim(),
        amount,
        purpose: billPurpose.trim(),
        requestedBy: billBy.trim(),
        invoice: billInvoice.trim(),
        site: billSite.trim() || "Yard",
        needsField: true,
        currency: billCurrency,
        ...(Number.isInteger(qty) && qty > 0 ? { qty } : {}),
        accountName: billAccountName.trim(),
        accountNumber: billAccount.trim(),
      };
    }
    if (!body.name && !body.seats && !body.bill) {
      setNotice("Write the company name, a person's name, or a bill.");
      return;
    }
    const hold = async (why: string) => {
      const cached = await loadYard();
      const company = withDraft(cached?.company ?? { name: companyName, vendors: [], payments: [] }, body);
      rememberCompany(company);
      applyNames(body);
      if (person) {
        await saveYard({
          ledger: ledger!,
          person: body.seats?.[person.id] ? { ...person, name: body.seats[person.id] } : person,
          people: people.map((item) => (body.seats?.[item.id] ? { ...item, name: body.seats[item.id] } : item)),
          company,
          outbox: cached?.outbox ?? [],
          pendingCompany: [...(cached?.pendingCompany ?? []), body],
        });
      }
      setOffline(true);
      setNotice(why);
      setSeatNames({});
      if (body.bill) {
        setBillVendor("");
        setBillAmount("");
        setBillPurpose("");
        setBillInvoice("");
        setBillQty("");
        setBillAccountName("");
        setBillAccount("");
      }
    };
    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await hold("No signal. The company is on this device and will sync when the signal is back. Do not release a new bill until it has synced.");
        return;
      }
      const res = await fetch("/api/company", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: within(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(data.error ?? "The company record was refused.");
        return;
      }
      rememberCompany(data.company);
      applyNames(body);
      setNotice(body.bill ? `Saved. The new bill is on the list. It is not quiet until the papers are real. ${typeof data.checked?.note === "string" ? data.checked.note : ""}`.trim() : "The company is saved.");
      setSeatNames({});
      setBillVendor("");
      setBillAmount("");
      setBillPurpose("");
      setBillInvoice("");
      setBillQty("");
      setBillAccountName("");
      setBillAccount("");
      const cached = await loadYard();
      if (cached && person && ledger) {
        const nextPerson = body.seats?.[person.id] ? { ...person, name: body.seats[person.id] } : person;
        const nextPeople = people.map((item) => (body.seats?.[item.id] ? { ...item, name: body.seats[item.id] } : item));
        await saveYard({ ...cached, person: nextPerson, people: nextPeople, company: data.company ?? cached.company, pendingCompany: cached.pendingCompany ?? [] });
      }
    } catch {
      await hold("No signal. The company is on this device and will sync when the signal is back. Do not release a new bill until it has synced.");
    }
  }

  async function leave() {
    await fetch("/api/enter", { method: "DELETE" }).catch(() => undefined);
    // Saved copies of company pages must not stay on a shared phone after sign-out.
    if ("serviceWorker" in navigator) navigator.serviceWorker.controller?.postMessage("clear-pages");
    // Changes made without signal that have not reached the server stay on the device, sealed. Nothing else is kept.
    if (await hasUnsent()) lockYard();
    else await clearYard();
    setPinReady(false);
    setPerson(null);
    setLedger(null);
    setOffline(false);
    setNotice(null);
    setStep("code");
    setSetup(null);
    setView("today");
  }

  if (locked) {
    return (
      <main className="shell welcome">
        <header className="welcome-head"><p className="mark">{BRAND}</p></header>
        <form className="locks rise" onSubmit={unlockDevice}>
          <p className="seat-copy">This device keeps a protected copy of your data so it works with no signal. Enter the PIN for this device to open it.</p>
          <div className="actions">
            <PasswordInput
              className="counter"
              
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(event) => setPinText(event.target.value)}
              placeholder="Device PIN"
              aria-label="Device PIN"
            />
            <button type="submit" className="primary">
              Open
            </button>
            <button type="button" onClick={() => void forgetDevice()}>
              I forgot the PIN
            </button>
          </div>
          {pinMessage ? <p className="notice">{pinMessage}</p> : null}
        </form>
      </main>
    );
  }

  if (person && !pinReady && !isUnlocked()) {
    return (
      <main className="shell welcome">
        <header className="welcome-head"><p className="mark">{BRAND}</p></header>
        <form className="locks rise" onSubmit={choosePin}>
          <p className="seat-copy">Choose a PIN for this device. It seals the copy of your data kept here, so a lost or borrowed phone shows nothing. It is never sent to the server. Six to twelve digits.</p>
          <div className="actions">
            <PasswordInput
              className="counter"
              
              inputMode="numeric"
              autoComplete="new-password"
              value={pin}
              onChange={(event) => setPinText(event.target.value)}
              placeholder="New PIN"
              aria-label="New PIN"
            />
            <PasswordInput
              className="counter"
              
              inputMode="numeric"
              autoComplete="new-password"
              value={pinAgain}
              onChange={(event) => setPinAgain(event.target.value)}
              placeholder="Same PIN again"
              aria-label="Same PIN again"
            />
            <button type="submit" className="primary">
              Seal this device
            </button>
          </div>
          {pinMessage ? <p className="notice">{pinMessage}</p> : null}
        </form>
      </main>
    );
  }

  if (!ready && !person) {
    return (
      <main className="shell splash" aria-busy="true">
        <section className="splash-intro" aria-labelledby="public-product-heading">
          <p className="splash-kicker">{BRAND} · BUSINESS CONTROL SOFTWARE</p>
          <h1 id="public-product-heading">Internal fraud and payment-control software for businesses.</h1>
          <p className="splash-description">
            Oasward separates payment requests, independent delivery checks and owner approvals. It helps businesses detect and challenge suspicious activity involving supplier payments, procurement, inventory, fuel and payroll.
          </p>
          <ul className="splash-capabilities">
            <li>Separate the person requesting a payment from the person approving it.</li>
            <li>Require independent checks of goods, work and delivery.</li>
            <li>Keep the owner in control of payment decisions.</li>
          </ul>
          <p className="splash-boundary">
            Oasward records and controls decisions. It does not hold money, connect to a bank or transfer funds. The company’s bank still pays.
          </p>
        </section>
        <p className="splash-line" role="status">Opening your company workspace</p>
      </main>
    );
  }

  if (!person || !ledger || !figures) {
    const doorDown = people.length === 0 && !needsOwnerCode && step === "code";
    const dot = step === "factor" || step === "setup" ? 1 : step === "face" || step === "face-setup" ? 2 : 0;
    const title =
      step === "code" ? (needsOwnerCode ? "Set up your company" : "Sign in") :
      step === "factor" || step === "setup" ? "Confirm it is you" :
      step === "recover" ? "Get back in" : "Confirm this device";
    return (
      <main className="shell welcome">
        <header className="welcome-head">
          <p className="mark">{BRAND}</p>
          <p className="tagline">Internal fraud and payment-control software that separates payment requests, delivery checks and owner approvals.</p>
        </header>
        {doorDown ? (
          <section className="locks">
            <h1 className="step-title">Cannot reach the server</h1>
            <p className="seat-copy">
              The connection is poor or the service is starting up. Nothing is lost. Try again in a moment.
            </p>
            <div className="actions">
              <button type="button" className="primary" onClick={() => { setNotice(null); void openDesk(); }}>
                Try again
              </button>
            </div>
          </section>
        ) : needsOwnerCode && step === "code" && intro ? (
          <section className="locks rise">
            <h1 className="step-title">Welcome. Let us protect your company.</h1>
            <p className="seat-copy">Setting up takes about three minutes. You do it once, on this phone.</p>
            <ol className="path">
              <li><b>1</b><span><strong>Your private code</strong>Only you know it. It is never stored in readable form.</span></li>
              <li><b>2</b><span><strong>Your phone</strong>Six numbers from an authenticator app, so a stolen code is not enough.</span></li>
              <li><b>3</b><span><strong>Your house device</strong>The computer or phone that stays at the office. Face or fingerprint.</span></li>
            </ol>
            <div className="actions">
              <button type="button" className="primary" onClick={() => setIntro(false)}>
                Begin setup
              </button>
            </div>
            <p className="fine-print">Add this to the home screen. That is the copy the company keeps. Fourteen days, one company, then the annual fee. The bills you file stay. After this, you open your own company. The practice bills are a tour. They are not a business, and they stop the moment your company starts.</p>
          </section>
        ) : (
        <form
          className="locks rise"
          onSubmit={(event) => {
            event.preventDefault();
            const handler = needsOwnerCode && step === "code" ? claim : step === "code" ? enter : step === "factor" || step === "setup" ? finish : null;
            if (handler) void once(() => handler(event));
          }}
        >
          {step !== "recover" ? (
            <div className="dots" aria-hidden="true">
              {[0, 1, 2].map((n) => (
                <span key={n} className={n <= dot ? "on" : ""} />
              ))}
            </div>
          ) : null}
          <h1 className="step-title">{title}</h1>
          {step === "code" && !needsOwnerCode ? (
            <p className="seat-copy">Your code, then six numbers from your phone. Owners also confirm with face or fingerprint on the house device.</p>
          ) : null}
          {step === "code" && needsOwnerCode ? (
            <div className="actions">
              <label className="field">
                <span>Owner setup code</span>
                <PasswordInput
                  className="counter"
                  
                  value={setupKey}
                  onChange={(event) => setSetupKey(event.target.value)}
                  placeholder="From whoever installed Oasward"
                  aria-label="Setup key"
                />
              </label>
              <label className="field">
                <span>Choose your private code</span>
                <PasswordInput
                  className="counter"
                  
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="At least four characters"
                  aria-label="Your code"
                />
              </label>
              <button type="submit" className="primary">
                Set my code
              </button>
            </div>
          ) : null}
          {step === "code" && !needsOwnerCode ? (
            <div className="actions">
              {doorList.length > 1 ? (
                <label className="field">
                  <span>Which company?</span>
                  <select
                    value={doorCompany}
                    onChange={(event) => {
                      const id = event.target.value;
                      setDoorCompany(id);
                      void fetch(`/api/enter?company=${encodeURIComponent(id)}`)
                        .then((response) => response.json())
                        .then((door) => {
                          setPeople(door.people ?? []);
                          if (door.seats && typeof door.seats.used === "number") setSeatUse(door.seats);
                        })
                        .catch(() => undefined);
                    }}
                    aria-label="Company"
                  >
                    {doorList.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="field">
                <span>Who are you?</span>
                <select value={who} onChange={(event) => setWho(event.target.value)} aria-label="Person">
                  {people.filter((item) => item.hasCode !== false).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <PasswordInput
                className="counter"
                
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="Your code"
                aria-label="Your code"
              />
              <button type="submit" className="primary" disabled={sending}>
                {sending ? "Working..." : "Next"}
              </button>
              <button type="button" className="quiet-link" onClick={() => setStep("recover")}>
                The phone is gone and I do not remember the code
              </button>
              <Link href="/practice" className="quiet-link">See sample bills before you sign in</Link>
            </div>
          ) : null}
          {step === "factor" || step === "setup" ? (
            <div className="actions">
              {step === "setup" && setup ? (
                <div className="setup-box">
                  <p>
                    <b className="num">1</b> Open an authenticator app on your phone (Google or Microsoft Authenticator) and add an account. Scan the picture, or choose "enter a setup key" (time based) and paste the key below.
                  </p>
                  <SetupQr secret={setup.secret} account={person?.name ?? seatNames[who] ?? who} />
                  <button type="button" className="keybox" onClick={() => void copyText(setup.secret, "key")}>
                    <span>{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</span>
                    <em>{copied === "key" ? "Copied. Now paste it in the app." : "Tap to copy the key"}</em>
                  </button>
                  <p>
                    <b className="num">2</b> Save these spare codes. Write them on paper and keep the paper at the office, not with the phone. Each works once.
                  </p>
                  <ul className="spares">
                    {setup.backups.map((spare) => (
                      <li key={spare}>{spare}</li>
                    ))}
                  </ul>
                  <button type="button" className="copyall" onClick={() => void copyText(setup.backups.join("\n"), "spares")}>
                    {copied === "spares" ? "Copied all spare codes" : "Copy all spare codes"}
                  </button>
                  <p>
                    <b className="num">3</b> The app now shows a <strong>6-digit number</strong> for Oasward. It changes every 30 seconds. Type that number below.
                  </p>
                  <p className="setup-note">Do not go back and start again once the app has the key: starting again makes a new key, and the one in your app stops working.</p>
                </div>
              ) : (
                <p>Type the six numbers on your phone. A spare code from the paper works once if the phone is gone and you still know the code.</p>
              )}
              <input
                className="counter"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={second}
                onChange={(event) => setSecond(event.target.value)}
                placeholder="6-digit number from the app"
                aria-label="Six numbers"
              />
              <button type="submit" className="primary" disabled={sending}>
                {sending ? "Working..." : "Next"}
              </button>
            </div>
          ) : null}
          {step === "face" || step === "face-setup" ? (
            <div className="actions">
              <p>
                {step === "face-setup"
                  ? `Use the computer or phone that stays at the house. It will ask for your face or fingerprint. ${BRAND} only checks that this is the device you register. It does not match your face to an identity card.`
                  : `The house device will ask for your face or fingerprint. ${BRAND} checks the device, not an identity card.`}
              </p>
              {step === "face-setup" ? (
                <div className="reg-field">
                  <label htmlFor="enrol-proof">Spare code from the paper, or the setup key</label>
                  <PasswordInput id="enrol-proof" value={enrol} onChange={(event) => setEnrol(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
                  <small>Needed once, to register the first device. A spare code is used up by this. The code and the six numbers alone cannot do it.</small>
                </div>
              ) : null}
              {step === "face-setup" ? (
                <label className="check">
                  <input type="checkbox" checked={house} onChange={(event) => setHouse(event.target.checked)} />
                  <span>This device stays at the house</span>
                </label>
              ) : null}
              <button type="button" className="primary" disabled={sending} onClick={() => void once(useFace)}>
                {sending ? "Working..." : "Check my face or fingerprint"}
              </button>
            </div>
          ) : null}
          {step === "recover" ? (
            <div className="recover">
              <p className="seat-copy">No officer can do this for you. Choose the way that fits what you still have.</p>
              <section className="recover-way">
                <h2 className="recover-title">I still have a trusted device and a spare code</h2>
                <p className="reg-hint">Use the device at the house, or the one kept away from it. The place you no longer have stops working.</p>
                <div className="reg-field">
                  <label htmlFor="rec-spare">Spare code from the paper</label>
                  <input id="rec-spare" value={spare} onChange={(event) => setSpare(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
                </div>
                <div className="reg-field">
                  <label htmlFor="rec-new">New code</label>
                  <PasswordInput id="rec-new" className="counter" value={nextCode} onChange={(event) => setNextCode(event.target.value)} />
                  <small>The code you will use from now on.</small>
                </div>
                <div className="actions">
                  <button type="button" className="primary" onClick={() => void recover()}>
                    Open the seat from the house
                  </button>
                </div>
              </section>
              <section className="recover-way">
                <h2 className="recover-title">I lost every device and every spare code</h2>
                <p className="reg-hint">Use the recovery key you wrote down. It starts a wait of at least 72 hours, and the owner is told. When the wait is over, use it again with a new code.</p>
                <div className="reg-field">
                  <label htmlFor="rec-key">Recovery key</label>
                  <input id="rec-key" value={recKey} onChange={(event) => setRecKey(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
                </div>
                <div className="actions">
                  <button type="button" onClick={() => void recoveryStep("start")}>
                    Start recovery with the key
                  </button>
                  <button type="button" onClick={() => void recoveryStep("complete")}>
                    Finish recovery after the wait
                  </button>
                </div>
              </section>
              <button type="button" className="quiet-link" onClick={() => setStep("code")}>
                ‹ Back to sign in
              </button>
            </div>
          ) : null}
          {notice ? <p className="notice">{notice}</p> : null}
        </form>
        )}
        <LegalLinks />
      </main>
    );
  }

  const seat = roleById(ledger.role);
  const visible = listedPayments().filter((payment) => matches(payment, ledger, filter));

  const dock = ledger.role === "chairman" && (live || tour);
  return (
    <main className={`shell${dock ? " has-dock" : ""}`}>
      <HideMoney on={ledger.role === "counter"} />
      <header className="top">
        <div className="brand">
          <h1 className="mark">{BRAND}</h1>
          <p className="eyebrow">{live || offline ? companyName || "This yard" : tour ? "Practice company · not yours" : "Your company is not open yet"}</p>
          {offline ? <p className="offline-tag" role="status">Offline copy</p> : null}
        </div>
        <div className="seat">
          <p className="eyebrow">{person.name}</p>
          <button type="button" onClick={() => void leave()}>
            Leave
          </button>
        </div>
        {view !== "centre" && view !== "home" && view !== "decide" && !(dock && (view === "holds" || view === "more")) ? <p className="fine">{BRAND} approves and records. It does not move money. Your bank still pays.</p> : null}
      </header>

      {ledger.frozen ? (
        <p className="lock-banner" role="status">
          Payment freeze is on. Bills cannot be released until you lift it.
        </p>
      ) : null}

      {ledger.role === "chairman" && (view === "centre" || view === "home" || view === "decide" || view === "more" || (!live && !tour)) ? null : (
      <section className="hero">
        <p className="kicker">{ledger.role === "chairman" ? "Money that has not left" : ledger.role === "counter" ? "Your gate" : "Held until a second key"}</p>
        <h2>{ledger.role === "counter" ? "Count what arrives" : nairaFull(figures.held)}</h2>
        <p>
          {ledger.role === "chairman"
            ? ledger.frozen
              ? "Payment freeze is on. Oasward will not release a payment until you lift it."
              : "One door for every department. You say yes or no."
            : `${seat.person}. ${seat.limit}`}
        </p>
        {ledger.role === "chairman" ? (
          <FreezeControl compact frozen={Boolean(ledger.frozen)} company={companyName} onFreeze={freeze} />
        ) : null}
      </section>
      )}

      {ledger.role === "chairman" && !live && !tour ? (
        <form className="locks open-company" onSubmit={(event) => void startCompany(event)}>
          <h2 className="step-title">Open your company</h2>
          <p className="seat-copy">One book for the payments. You see what left.</p>
          <label className="field">
            <span>Company</span>
            <input className="counter" value={yardName} onChange={(event) => setYardName(event.target.value)} placeholder="Company name" aria-label="Company name" />
          </label>
          <label className="field">
            <span>What it does</span>
            <select value={trade} onChange={(event) => { setTrade(event.target.value); setStartLine(sectorNote(event.target.value).line); }} aria-label="Industry">
              {INDUSTRIES.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <p className="fine-print">{sectorNote(trade).pain}</p>
          <div className="chips" aria-label="Owner line">
            {LINES_BY_SIZE.map((line) => (
              <button key={line} type="button" aria-pressed={startLine === line} onClick={() => setStartLine(line)}>
                {naira(line)}
              </button>
            ))}
          </div>
          <p className="fine-print">Above this line, only you release.</p>
          <label className="field">
            <span>Finance</span>
            <input className="counter" value={seatNames.amaka ?? ""} onChange={(event) => setSeatNames((current) => ({ ...current, amaka: event.target.value }))} placeholder="Full name" aria-label="Finance" />
          </label>
          <p className="fine-print">Releases a junior bill. Cannot release their own.</p>
          <label className="field">
            <span>Procurement</span>
            <input className="counter" value={seatNames.chinedu ?? ""} onChange={(event) => setSeatNames((current) => ({ ...current, chinedu: event.target.value }))} placeholder="Full name" aria-label="Procurement" />
          </label>
          <p className="fine-print">Asks for the bill. Does not pay it.</p>
          <label className="field">
            <span>Site</span>
            <input className="counter" value={seatNames.tunde ?? ""} onChange={(event) => setSeatNames((current) => ({ ...current, tunde: event.target.value }))} placeholder="Optional" aria-label="Site" />
          </label>
          <label className="field">
            <span>Gate counter</span>
            <input className="counter" value={seatNames.ibrahim ?? ""} onChange={(event) => setSeatNames((current) => ({ ...current, ibrahim: event.target.value }))} placeholder="Full name" aria-label="Gate counter" />
          </label>
          <p className="fine-print">Counts what arrived. Does not pay.</p>
          <label className="field">
            <span>Second counter</span>
            <input className="counter" value={seatNames.fatima ?? ""} onChange={(event) => setSeatNames((current) => ({ ...current, fatima: event.target.value }))} placeholder="Optional" aria-label="Second gate counter" />
          </label>
          <label className="check">
            <input type="checkbox" checked={watchOn} onChange={(event) => setWatchOn(event.target.checked)} />
            <span>Watch the account. Every line that comes back stays on your history. A line that does not belong is flagged, and you call the bank to stop it or recall it.</span>
          </label>
          <button type="submit" className="primary" disabled={starting}>{starting ? "Opening…" : "Start this company"}</button>
          <button type="button" onClick={() => setTour(true)}>Practice first</button>
        </form>
      ) : (
      <>
      {!live && view !== "decide" ? (
        <p className="notice">
          Practice company. The sample bills are not yours.
          {ledger.role === "chairman" ? (
            <button type="button" onClick={() => setTour(false)}>Open my company</button>
          ) : (
            " The owner has not started the company yet."
          )}
        </p>
      ) : null}
      {trail > 0 && view !== "today" && !(dock && TAB_VIEWS.includes(view)) ? (
        <button type="button" className="viewback" onClick={() => window.history.back()}>‹ Back</button>
      ) : null}
      {!dock ? (
      <nav className="nav" aria-label="Sections">
        {(ledger.role === "chairman"
          ? ([
              ["centre", "Centre"],
              ["today", "Today"],
              ["departments", "Teams"],
              ["holds", "Bills"],
              ["record", "Notes"],
              ["yard", "Your company"],
              ["offer", "Offer"],
            ] as const)
          : ledger.role === "finance"
            ? ([
                ["holds", "Bills"],
                ["bank", "Bank"],
                ["channel", "Channel"],
                ["vendors", "Vendors"],
                ["record", "Record"],
              ] as const)
            : ([
                ["holds", "Bills"],
                ["channel", "Channel"],
                ["vendors", "Vendors"],
                ["record", "Record"],
              ] as const)
        ).map(([id, label]) => (
          <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={() => { setNotice(null); setView(id); }}>
            {label}
          </button>
        ))}
      </nav>
      ) : null}

      {notice && view !== "decide" ? <p className="notice">{notice}</p> : null}

      {view === "home" && ledger.role === "chairman" ? (
        <Home ledger={ledger} company={companyName} onDecide={() => setView("decide")} onFreeze={(on) => freeze(on)} />
      ) : null}
      {view === "decide" && ledger.role === "chairman" ? (
        <Decide ledger={ledger} company={companyName} message={notice} onRelease={(id, why) => release(id, why)} onRefuse={(id, why) => refuse(id, why)} onDone={() => setView("home")} />
      ) : null}
      {view === "more" && ledger.role === "chairman" ? <MoreView onOpen={(next) => { setNotice(null); setView(next); }} /> : null}

      {view === "yard" && ledger.role === "chairman" ? (
        <form className="actions" onSubmit={(event) => void saveCompany(event)}>
          <p>{live ? "File the next bill before anyone tells the bank to pay. Write who asked, the vendor, and the invoice. A gate counter still has to count what arrived. With no signal the bill stays on this phone and syncs later. Do not release it until it has synced. This does not connect to a bank." : "This is the practice book. A bill you add here is not your company. Start the company first if this is the real one."}</p>
          <input className="counter" value={yardName} onChange={(event) => setYardName(event.target.value)} placeholder="Company name" aria-label="Company name" />
          {people.map((item) => (
            <input
              key={item.id}
              className="counter"
              value={seatNames[item.id] ?? ""}
              onChange={(event) => setSeatNames((current) => ({ ...current, [item.id]: event.target.value }))}
              placeholder={item.name}
              aria-label={`Name for ${item.name}`}
            />
          ))}
          <input className="counter" value={billVendor} onChange={(event) => setBillVendor(event.target.value)} placeholder="Vendor name" aria-label="Vendor name" />
          <input className="counter" inputMode="numeric" value={billAmount} onChange={(event) => setBillAmount(event.target.value)} placeholder="Amount, whole units" aria-label="Amount" />
          <select value={billCurrency} onChange={(event) => setBillCurrency(event.target.value)} aria-label="Currency of this bill">
            <option value="NGN">NGN</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
            <option value="GBP">GBP</option>
            <option value="CNY">CNY</option>
            <option value="HKD">HKD</option>
          </select>
          <input className="counter" inputMode="numeric" value={billQty} onChange={(event) => setBillQty(event.target.value)} placeholder="How many" aria-label="Quantity" />
          <input className="counter" value={billPurpose} onChange={(event) => setBillPurpose(event.target.value)} placeholder="What the bill is for, including the goods, such as diesel" aria-label="What the bill is for" />
          <input className="counter" value={billAccountName} onChange={(event) => setBillAccountName(event.target.value)} placeholder="Name on the bank account" aria-label="Name on the bank account" />
          <input className="counter" value={billAccount} onChange={(event) => setBillAccount(event.target.value)} placeholder="Account or IBAN" aria-label="Account number" />
          <input className="counter" value={billBy} onChange={(event) => setBillBy(event.target.value)} placeholder="Who asked for it" aria-label="Who asked for it" />
          <input className="counter" value={billInvoice} onChange={(event) => setBillInvoice(event.target.value)} placeholder="Invoice number" aria-label="Invoice number" />
          <input className="counter" value={billSite} onChange={(event) => setBillSite(event.target.value)} placeholder="Site" aria-label="Site" />
          <button type="submit" className="primary">Save this company</button>
        </form>
      ) : null}

      {view === "bank" && (ledger.role === "finance" || ledger.role === "chairman") ? (
        <BankPanel
          ledger={ledger}
          company={companyName}
          onChange={(next, message) => {
            void update(next, message);
          }}
        />
      ) : null}

      {view === "centre" && ledger.role === "chairman" ? (
        <Centre
          ledger={ledger}
          offline={offline}
          company={companyName}
          opened={{ today: false }}
          onHome={() => setView("home")}
          onOpen={(id) => {
            setOpenId(id);
            setView("holds");
          }}
          onFreeze={freeze}
          onChange={(next, message) => {
            void update(next, message);
          }}
          onOpened={(data) => {
            if (data.ledger) setLedger(data.ledger);
            if (data.company) {
              rememberCompany(data.company as YardCompany);
              setCompanyName(data.company.name);
            }
            setNotice(data.company?.name ? `${data.company.name} is the open book. Its chairs and codes do not open another company.` : "The book is open.");
            void fetch("/api/enter")
              .then((response) => response.json())
              .then((door) => {
                if (Array.isArray(door.people)) setPeople(door.people);
                if (door.seats && typeof door.seats.used === "number") setSeatUse(door.seats);
              })
              .catch(() => undefined);
          }}
        />
      ) : null}

      {view === "today" ? (
        <TodayView
          ledger={ledger}
          onOpen={(id) => {
            setOpenId(id);
            setView("holds");
          }}
          onIndustry={moveIndustry}
          onRollout={moveRollout}
        />
      ) : null}
      {view === "today" && ledger.role === "chairman" ? (
        <OwnerLocks
          ledger={ledger}
          vendorId={kinVendor}
          sentence={kinText}
          onVendor={setKinVendor}
          onSentence={setKinText}
          onLine={setLine}
          onFreeze={freezeFamily}
        />
      ) : null}

      {view === "departments" ? (
        <DepartmentsView
          ledger={ledger}
          onOpen={(id) => {
            setOpenId(id);
            setView("holds");
          }}
        />
      ) : null}

      {view === "desk" ? (
        <DeskView
          ledger={ledger}
          hard={figures.hard}
          ready={figures.ready}
          released={figures.released}
          onLine={setLine}
        />
      ) : null}

      {view === "channel" ? <ChannelView ledger={ledger} /> : null}

      {view === "holds" ? (
        <>
          {dock ? (
            <header className="page-head">
              <h2>Bills</h2>
              <p>{BRAND} approves and records. Your bank still pays.</p>
            </header>
          ) : null}
          {ledger.role === "finance" || ledger.role === "procurement" || ledger.role === "site" ? (
            <form className="card" onSubmit={(event) => void fileOwnBill(event)}>
              <span>File a bill</span>
              <input className="counter" value={billVendor} onChange={(event) => setBillVendor(event.target.value)} placeholder="Vendor" aria-label="Vendor" />
              <input className="counter" value={billAmount} onChange={(event) => setBillAmount(event.target.value)} placeholder="Amount" aria-label="Amount" inputMode="numeric" />
              <input className="counter" value={billPurpose} onChange={(event) => setBillPurpose(event.target.value)} placeholder="What it is for" aria-label="Purpose" />
              <input className="counter" value={billInvoice} onChange={(event) => setBillInvoice(event.target.value)} placeholder="Invoice number" aria-label="Invoice" />
              <input className="counter" value={billQty} onChange={(event) => setBillQty(event.target.value)} placeholder="How many" aria-label="Quantity" inputMode="numeric" />
              <input className="counter" value={billAccountName} onChange={(event) => setBillAccountName(event.target.value)} placeholder="Name on the account" aria-label="Account name" />
              <input className="counter" value={billAccount} onChange={(event) => setBillAccount(event.target.value)} placeholder="Account number" aria-label="Account number" />
              <button type="submit" className="primary">File it under my name</button>
            </form>
          ) : null}
          <BillsSummary ledger={ledger} live={live} />
          <div className="chips">
            {(
              [
                ["open", "Open"],
                ["hard", "Hard stop"],
                ["owner", "Needs the owner"],
                ["proof", "Needs proof"],
                ["ready", "Waiting for a second person"],
                ["decided", "Decided"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          {filter === "ready" ? (
            <p className="oh-note" role="status">
              These bills passed the checks made so far. Each one still needs a second person to release it, and it is not approved or proven safe until then.
            </p>
          ) : null}
          <div className="list">
            {visible.map((payment) => (
              <HoldCard
                key={payment.id}
                payment={payment}
                ledger={ledger}
                open={openId === payment.id}
                reason={reason}
                counter={counter}
                countQty={countQty}
                live={live}
                ticketNo={ticketNo}
                onToggle={() => setOpenId(openId === payment.id ? null : payment.id)}
                onReason={setReason}
                onCounter={setCounter}
                onCountQty={setCountQty}
                onTicket={setTicketNo}
                onRelease={() => release(payment.id)}
                onRefuse={() => refuse(payment.id)}
                onConfirm={() => confirm(payment.id)}
                onTicketFile={() => fileTicket(payment.id)}
              />
            ))}
            {visible.length === 0 ? <p className="muted">Nothing in this filter.</p> : null}
          </div>
        </>
      ) : null}

      {view === "vendors" ? <VendorList ledger={ledger} /> : null}

      {view === "record" ? (
        <RecordView
          ledger={ledger}
          note={note}
          people={people}
          seatWho={seatWho}
          seatCode={seatCode}
          addName={addName}
          addRole={addRole}
          seatsUsed={seatUse.used}
          seatsIncluded={seatUse.included}
          onSeatWho={setSeatWho}
          onSeatCode={setSeatCode}
          onAddName={setAddName}
          onAddRole={setAddRole}
          onGive={giveSeat}
          onAdd={addPerson}
          onRemove={removePerson}
          onNote={setNote}
          onSpeak={speak}
          onReset={reset}
          onAway={addAway}
        />
      ) : null}

      {view === "offer" && ledger.role === "chairman" ? (
        <OfferView buyer={buyer} sites={sites} companies={companies} volume={volume} billing={billing} onBilling={setBilling} onBuyer={setBuyer} onSites={setSites} onCompanies={setCompanies} onVolume={setVolume} />
      ) : null}
      </>
      )}
      <LegalLinks />
      {dock ? <Dock view={view} ledger={ledger} onGo={(next) => { setNotice(null); setView(next); }} /> : null}
    </main>
  );
}

/**
 * A gate counter counts goods. They do not need to see what a bill is worth, so naira amounts are
 * removed from every sentence on their screen before it is drawn. This is what a person sees.
 * The figures still arrive on the device, so it is not a defence against someone who inspects the page.
 */
function HideMoney({ on }: { on: boolean }) {
  useLayoutEffect(() => {
    if (!on) return;
    const amount = /₦\s?[0-9][0-9,.]*\s?(?:bn|billion|million|m|k)?/gi;
    const clean = (root: Node) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = node.nodeValue ?? "";
        if (text.includes("₦")) node.nodeValue = text.replace(amount, "an amount");
        node = walker.nextNode();
      }
    };
    clean(document.body);
    const watch = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "characterData") clean(change.target);
        change.addedNodes.forEach(clean);
      }
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [on]);
  return null;
}

function matches(payment: Payment, ledger: Ledger, filter: Filter): boolean {
  const status = statusOf(payment, ledger);
  if (filter === "open") return status !== "released" && status !== "rejected";
  if (filter === "hard") return status === "hard";
  if (filter === "proof") return status === "needs-proof";
  if (filter === "owner") return status === "needs-owner";
  if (filter === "ready") return status === "ready" || status === "needs-chairman";
  return status === "released" || status === "rejected";
}

export function OwnerLocks({
  ledger,
  vendorId,
  sentence,
  onVendor,
  onSentence,
  onLine,
  onFreeze,
}: {
  ledger: Ledger;
  vendorId: string;
  sentence: string;
  onVendor: (value: string) => void;
  onSentence: (value: string) => void;
  onLine: (line: number) => void;
  onFreeze: () => void;
}) {
  const listed = new Set(familyLines(ledger).map((item) => item.id));
  const open = listedVendors().filter((vendor) => !listed.has(vendor.id));
  return (
    <section className="locks">
      <div className="section-title">
        <h3>Your line</h3>
        <p>{nairaFull(ledger.line)}</p>
      </div>
      <div className="line-row">
        {LINES_BY_SIZE.map((line) => (
          <button key={line} type="button" aria-pressed={ledger.line === line} onClick={() => onLine(line)}>
            {naira(line)}
          </button>
        ))}
      </div>
      <p className="muted">Only you move this. A red mark stays red until you release it. No officer can clear it.</p>
      <div className="section-title">
        <h3>Family list</h3>
      </div>
      {familyLines(ledger).map((item) => (
        <p key={item.id} className="flag">
          <strong>{item.name}</strong>
          <span>{item.line}</span>
        </p>
      ))}
      <div className="actions">
        <select value={vendorId} onChange={(event) => onVendor(event.target.value)} aria-label="Company">
          {open.map((vendor) => (
            <option key={vendor.id} value={vendor.id}>
              {vendor.name}
            </option>
          ))}
        </select>
        <input
          className="counter"
          value={sentence}
          onChange={(event) => onSentence(event.target.value)}
          placeholder="Who this company belongs to"
          aria-label="Who this company belongs to"
        />
        <button type="button" onClick={onFreeze}>
          Freeze this company
        </button>
      </div>
    </section>
  );
}

export function TodayView({
  ledger,
  onOpen,
  onIndustry,
  onRollout,
}: {
  ledger: Ledger;
  onOpen: (id: string) => void;
  onIndustry: (id: string) => void;
  onRollout: (step: number) => void;
}) {
  const plan = rolloutNow(ledger);
  const industry = industryById(ledger.industry || "oil");
  const mine = listedPayments().filter((payment) => onThisStep(payment, ledger));
  const open = mine.filter((payment) => {
    const status = statusOf(payment, ledger);
    return status === "hard" || status === "needs-owner";
  });
  const waiting = mine.filter((payment) => statusOf(payment, ledger) === "needs-proof").length;
  const oil = (ledger.industry || "oil") === "oil";
  return (
    <>
      <ol className="steps">
        <li>Every department sends its bills here. Paper does not pay.</li>
        <li>Red means do not pay.</li>
        <li>You only press Pay or No.</li>
      </ol>
      {ledger.role === "chairman" ? (
        <div className="actions">
          <select value={ledger.industry || "oil"} onChange={(event) => onIndustry(event.target.value)} aria-label="Industry">
            {INDUSTRIES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          {oil && plan.step < ROLLOUT.length - 1 ? (
            <button type="button" onClick={() => onRollout(plan.step + 1)}>
              Open the next gate
            </button>
          ) : null}
        </div>
      ) : null}
      <p className="seat-copy">
        {oil
          ? `${plan.week}. ${plan.line}`
          : `${industry.name} starts at ${industry.start.toLowerCase()}. ${industry.trades}. The same rules. This sample's bills are an oil company, so they stay off this list.`}
      </p>
      <div className="list">
        {morningRows(open, ledger).map((payment) => (
          <button key={payment.id} type="button" className="pile" onClick={() => onOpen(payment.id)}>
            {goodsLine(payment, ledger)}
          </button>
        ))}
      </div>
      {waiting > 0 ? (
        <p className="muted">
          {waiting} more {waiting === 1 ? "is" : "are"} waiting for someone outside the bosses to count the work. Those cannot be paid yet.
        </p>
      ) : null}
    </>
  );
}

export function DepartmentsView({ ledger, onOpen }: { ledger: Ledger; onOpen: (id: string) => void }) {
  const [dept, setDept] = useState<Department | "All">("All");
  const rows = listedPayments().filter((payment) => {
    const status = statusOf(payment, ledger);
    if (status === "released" || status === "rejected") return false;
    return dept === "All" || departmentOf(payment) === dept;
  });
  return (
    <>
      <p className="seat-copy">
        Offshore, loading, electrical, people, cleaning, and the yard use the same door. Fitters and welders are counted at the yard. A worker’s performance, here, is simple. The work you paid for arrived, or it did not. Still on paper this step:{" "}
        {DEPARTMENTS.filter((name) => !rolloutNow(ledger).open.includes(name)).join(", ") || "none"}.
      </p>
      <div className="chips">
        <button type="button" aria-pressed={dept === "All"} onClick={() => setDept("All")}>
          All
        </button>
        {DEPARTMENTS.map((name) => (
          <button key={name} type="button" aria-pressed={dept === name} onClick={() => setDept(name)}>
            {name}
          </button>
        ))}
      </div>
      <div className="list">
        {morningRows(rows, ledger).map((payment) => (
          <button key={payment.id} type="button" className="pile" onClick={() => onOpen(payment.id)}>
            {goodsLine(payment, ledger)}
          </button>
        ))}
      </div>
    </>
  );
}

export function DeskView({
  ledger,
  hard,
  ready,
  released,
  onLine,
}: {
  ledger: Ledger;
  hard: number;
  ready: number;
  released: number;
  onLine: (line: number) => void;
}) {
  const peak = Math.max(...HISTORY.map((row) => row.left + row.held));
  return (
    <>
      <div className="grid stats">
        <article className="card">
          <span>Hard stops</span>
          <strong>{hard}</strong>
        </article>
        <article className="card">
          <span>Ready now</span>
          <strong>{naira(ready)}</strong>
        </article>
        <article className="card">
          <span>Released in this sitting</span>
          <strong>{naira(released)}</strong>
        </article>
        <article className="card">
          <span>Sample, gone before {BRAND}</span>
          <strong>
            <em>{naira(SAMPLE_GONE)}</em>
          </strong>
        </article>
      </div>

      <div className="section-title">
        <h3>The rules</h3>
      </div>
      <div className="laws">
        {LAWS.map((law) => (
          <article key={law.n} className="rule">
            <b>{law.n}</b>
            <div>
              <h3>{law.title}</h3>
              <p>{law.body}</p>
            </div>
          </article>
        ))}
      </div>

      <div className="section-title">
        <h3>The officers</h3>
        <p>One hand</p>
      </div>
      <div className="vendors">
        {OFFICERS.map((officer) => {
          const bills = listedPayments().filter((payment) => payment.requestedBy === officer.name || ledger.proofs[payment.id]?.by === officer.name);
          return (
            <article key={officer.name} className="vendor">
              <div className="vendor-head">
                <h3>{officer.name}</h3>
                <span className="tag hard">{officer.seat}</span>
              </div>
              <p className="muted">
                {bills.length === 0
                  ? "No bill in this queue carries this name. A signature from this seat still would not pay an officer’s bill."
                  : `${bills.length} bill${bills.length === 1 ? "" : "s"} carry this name. None of them can be paid by another officer.`}
              </p>
            </article>
          );
        })}
      </div>

      <div className="split">
        <section>
          <div className="section-title">
            <h3>Chairman line</h3>
            <p>{nairaFull(ledger.line)}</p>
          </div>
          <div className="line-row">
            {ledger.role === "chairman" ? (
              LINES_BY_SIZE.map((line) => (
                <button key={line} type="button" aria-pressed={ledger.line === line} onClick={() => onLine(line)}>
                  {naira(line)}
                </button>
              ))
            ) : (
              <p className="muted">Officers do not move the line, the family list, or a red mark.</p>
            )}
          </div>
          <p className="muted">Above this line, only the chairman’s key releases. Invoices in the top tenth under it are a hard stop.</p>
        </section>
        <section className="bar-card">
          <div className="section-title">
            <h3>Sample history</h3>
            <p>₦ million</p>
          </div>
          <div className="bars" aria-hidden="true">
            {HISTORY.map((row) => (
              <div key={row.q} className="col">
                <div className="stack">
                  <div className="held" style={{ height: `${(row.held / peak) * 100}%` }} />
                  <div className="left" style={{ height: `${(row.left / peak) * 100}%` }} />
                </div>
                <small>{row.q}</small>
              </div>
            ))}
          </div>
          <div className="legend">
            <span>
              <i className="swatch left" /> Left
            </span>
            <span>
              <i className="swatch held" /> Would have been held
            </span>
          </div>
        </section>
      </div>
    </>
  );
}

export function BillsSummary({ ledger, live }: { ledger: Ledger; live: boolean }) {
  const c = billCounts(ledger, live);
  const items: [string, number, string][] = [
    ["▲ Hard stop", c.hard, "critical"],
    ["● Needs proof", c.proof, "review"],
    ["● Needs the owner", c.owner, "review"],
    ["i Ready for second key", c.ready, "info"],
    ...(live ? ([["● Released, not confirmed paid", c.releasedUnconfirmed, "review"], ["✓ Paid, confirmed", c.paid, "ok"]] as [string, number, string][]) : []),
    ["– Refused", c.refused, "neutral"],
  ];
  // Two sources, never mixed: what Oasward itself recorded, and what was checked against the bank statement.
  const recorded = c.hard + c.proof + c.owner + c.ready + c.releasedUnconfirmed + c.refused + c.paid;
  return (
    <section className="bill-sources" aria-label="Bills by source and status">
      <div className="bill-split">
        <p><span>Recorded in {BRAND}</span><b className="oh-fig sm">{recorded}</b></p>
        <p className={live && c.paid > 0 ? "ok" : ""}>
          <span>Confirmed on bank statement</span>
          {live ? <b className="oh-fig sm">{c.paid}</b> : <small>Practice: nothing is sent</small>}
        </p>
      </div>
      <ul className="bill-summary" aria-label="Bills by status">
        {items.map(([label, n, tone]) => (
          <li key={label} className={`${tone} ${n === 0 ? "zero" : ""}`}><span>{label}</span><b className="oh-fig sm">{n}</b></li>
        ))}
      </ul>
    </section>
  );
}

export function HoldCard({
  payment,
  ledger,
  open,
  reason,
  counter,
  countQty,
  live,
  ticketNo,
  onToggle,
  onReason,
  onCounter,
  onCountQty,
  onTicket,
  onRelease,
  onRefuse,
  onConfirm,
  onTicketFile,
}: {
  payment: Payment;
  ledger: Ledger;
  open: boolean;
  reason: string;
  counter: string;
  countQty: string;
  live: boolean;
  ticketNo: string;
  onToggle: () => void;
  onReason: (value: string) => void;
  onCounter: (value: string) => void;
  onCountQty: (value: string) => void;
  onTicket: (value: string) => void;
  onRelease: () => void;
  onRefuse: () => void;
  onConfirm: () => void;
  onTicketFile: () => void;
}) {
  const vendor = vendorById(payment.vendorId);
  const status = statusOf(payment, ledger);
  const flags = flagsFor(payment, ledger);
  const block = releaseBlock(payment, ledger);
  const proofBlock = confirmBlock(payment, ledger);
  const line = billLine(payment, ledger, live);
  return (
    <article className="hold">
      <div className="hold-head">
        <div>
          <h3>
            {payment.id} · {vendor.name}
          </h3>
          <p className="muted">{payment.purpose}</p>
        </div>
        {ledger.role === "counter" ? null : <div className="amount">{naira(payment.amount)}</div>}
      </div>
      <div className="tags">
        <span className={`tag ${status === "hard" ? "hard" : status === "needs-proof" ? "proof" : status === "needs-owner" ? "watch" : status === "ready" ? "ready" : ""}`}>
          <span aria-hidden="true">{line.mark}</span> {line.label}
        </span>
        <span className="tag">{payment.site}</span>
      </div>
      <p className="oh-note bill-note">{line.note}</p>
      <div className="actions" style={{ marginTop: 12 }}>
        <button type="button" onClick={onToggle}>
          {open ? "Close" : "Open"}
        </button>
      </div>
      {open ? (
        <div className="detail">
          <p className="meta">
            <span>Requested by {payment.requestedBy}</span>
            <span>
              Invoice {payment.invoice}
              {payment.po ? ` · ${payment.po}` : " · no purchase order"}
            </span>
            <span>
              {vendor.bank} {maskAccount(vendor.accountNumber, ledger.role)} · {vendor.accountName}
            </span>
            {ledger.role !== "counter" && payment.qty ? <span>{payment.qty} on the invoice</span> : null}
            {(ledger.role !== "counter" ? ledger.measured?.[payment.id] ?? [] : []).map((item) => (
              <span key={item.by}>{item.by} counted {item.qty}</span>
            ))}
            {ledger.proofs[payment.id] ? <span>Confirmed by {ledger.proofs[payment.id].by}</span> : null}
            {sameGoods(payment, ledger).length > 1 ? (
              <span>Same goods this week: {sameGoods(payment, ledger).map((item) => item.id).join(", ")}</span>
            ) : null}
          </p>
          {flags.map((flag) => (
            <p key={flag.code} className="flag">
              <strong>{flag.title}</strong>
              <span>{flag.detail}</span>
            </p>
          ))}
          {block ? <p className="block-note">{block}</p> : null}
          {!block && status !== "released" && status !== "rejected" ? (
            <textarea
              value={reason}
              onChange={(event) => onReason(event.target.value)}
              placeholder={flags.some((flag) => flag.severity === "hard") ? "Why this override is worth the record, at least 20 characters" : "Note for the record, optional"}
              aria-label="Reason"
            />
          ) : null}
          <div className="actions">
            <button type="button" className="primary" onClick={onRelease} disabled={Boolean(block) || (flags.some((flag) => flag.severity === "hard") && ledger.role === "chairman" && reason.trim().length < 20)}>
              {flags.some((flag) => flag.severity === "hard") && ledger.role === "chairman" && !block ? "Override and release" : "Release"}
            </button>
            <button type="button" className="warn" onClick={onRefuse}>
              Refuse
            </button>
            {payment.needsField && !proofBlock?.startsWith("Already counted") && (ledger.role === "counter" || ledger.role === "chairman") ? (
              <>
                {ledger.role === "chairman" ? (
                  <select
                    className="counter"
                    value={counter}
                    onChange={(event) => onCounter(event.target.value)}
                    aria-label="Who counted the goods"
                  >
                    <option value="">Who counted the goods</option>
                    {COUNTERS.map((person) => (
                      <option key={person.name} value={person.name}>
                        {person.name}, {person.seat}
                      </option>
                    ))}
                  </select>
                ) : null}
                {live ? (
                  <input
                    className="counter"
                    inputMode="numeric"
                    value={countQty}
                    onChange={(event) => onCountQty(event.target.value)}
                    placeholder="How many did you count"
                    aria-label="How many did you count"
                  />
                ) : null}
                <button type="button" onClick={onConfirm} disabled={Boolean(proofBlock)}>
                  File the gate
                </button>
              </>
            ) : null}
            {payment.needsField && ledger.role === "counter" && !ledger.tickets?.[payment.id] ? (
              <>
                <input className="counter" value={ticketNo} onChange={(event) => onTicket(event.target.value)} placeholder="Gate or weighbridge ticket" aria-label="Gate ticket" />
                <button type="button" onClick={onTicketFile}>File the ticket</button>
              </>
            ) : null}
          </div>
          {proofBlock && payment.needsField ? <p className="muted">{proofBlock}</p> : null}
        </div>
      ) : null}
    </article>
  );
}

export function ChannelView({ ledger }: { ledger: Ledger }) {
  const rows = listedPayments().filter((payment) => {
    const status = statusOf(payment, ledger);
    return status !== "released" && status !== "rejected";
  });
  return (
    <>
      <p className="seat-copy">
        A camera watches the yard. It cannot read a paper bill, and it cannot tell an empty truck from a full one. This channel is the bill. A link that is only an officer’s signature stays open. Money does not move until the owner closes it.
      </p>
      <div className="list">
        {rows.map((payment) => {
          const links = chainFor(payment, ledger);
          return (
            <article key={payment.id} className="hold">
              <div className="hold-head">
                <div>
                  <h3>
                    {payment.id} · {vendorById(payment.vendorId).name}
                  </h3>
                  <p className="muted">{payment.purpose}</p>
                </div>
                {ledger.role === "counter" ? null : <div className="amount">{naira(payment.amount)}</div>}
              </div>
              <ol className="chain">
                {links.map((link) => (
                  <li key={link.id} className={link.state}>
                    <i />
                    <div>
                      <strong>{link.label}</strong>
                      <span>{link.detail}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </article>
          );
        })}
      </div>
    </>
  );
}

export function VendorList({ ledger }: { ledger: Ledger }) {
  const vendors = listedVendors();
  if (vendors.length === 0) {
    return <p className="muted">No supplier is on this book yet. A bill files one when it is saved.</p>;
  }
  return (
    <div className="vendors">
      {listedVendors().map((vendor) => {
        const signal = vendorSignals(vendor, ledger);
        return (
          <article key={vendor.id} className="vendor">
            <div className="vendor-head">
              <h3>{vendor.name}</h3>
              <span className={`tag ${signal.band}`}>{bandLabel(signal.band)}</span>
            </div>
            <p className="muted">
              {vendor.cac} · TIN {vendor.tin || "not returned"}
            </p>
            <p className="muted">
              {vendor.bank} {maskAccount(vendor.accountNumber, ledger.role)} · {vendor.accountName}
            </p>
            {vendor.directors ? <p className="muted">Directors: {vendor.directors}</p> : null}
            {ledger.role === "counter" ? null : <p className="muted">Sample paid before this queue: {naira(vendor.historicalPaid)}</p>}
            {signal.lines.map((line) => (
              <p key={line} className="flag">
                <span>{line}</span>
              </p>
            ))}
          </article>
        );
      })}
    </div>
  );
}

export function OfferView({
  buyer,
  sites,
  companies,
  volume,
  billing,
  onBilling,
  onBuyer,
  onSites,
  onCompanies,
  onVolume,
}: {
  buyer: Customer;
  sites: number;
  companies: number;
  volume: Volume;
  billing: Billing;
  onBilling: (value: Billing) => void;
  onBuyer: (value: Customer) => void;
  onSites: (value: number) => void;
  onCompanies: (value: number) => void;
  onVolume: (value: Volume) => void;
}) {
  return (
    <>
      <p className="seat-copy">{PROMISE}</p>
      <p className="seat-copy">{offerLine(buyer, sites, companies, volume, billing)}</p>
      <div className="actions">
        <select value={buyer} onChange={(event) => onBuyer(event.target.value as Customer)} aria-label="Kind of company">
          {CUSTOMERS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select value={billing} onChange={(event) => onBilling(event.target.value as Billing)} aria-label="How it is paid">
          {BILLING.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select value={volume} onChange={(event) => onVolume(event.target.value as Volume)} aria-label="Money that moves in a year">
          {VOLUME.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <label className="field-label">
          Sites
          <input
            className="counter"
            type="number"
            min={1}
            max={99}
            value={sites}
            onChange={(event) => onSites(Number(event.target.value))}
          />
        </label>
        <label className="field-label">
          Companies in the group
          <input
            className="counter"
            type="number"
            min={1}
            max={99}
            value={companies}
            onChange={(event) => onCompanies(Number(event.target.value))}
          />
        </label>
      </div>
      <div className="section-title">
        <h3>What moves the fee</h3>
      </div>
      <ol className="audit audit-plain">
        {MOVES.map((item) => (
          <li key={item}>
            <span>{item}</span>
          </li>
        ))}
      </ol>
      <p className="muted">{NOT_A_CUT} Workers are not charged. The record of payments is not for sale.</p>
      <p className="seat-copy">The price on this screen is a guide for a contract. This app does not take a card, and it does not sell a subscription inside Apple or Samsung.</p>
      <div className="section-title">
        <h3>A company with many sites</h3>
      </div>
      {SCALE.map((line) => (
        <p key={line} className="seat-copy">{line}</p>
      ))}
    </>
  );
}

export function RecordView({
  ledger,
  note,
  people,
  seatWho,
  seatCode,
  addName,
  addRole,
  seatsUsed,
  seatsIncluded,
  onSeatWho,
  onSeatCode,
  onAddName,
  onAddRole,
  onGive,
  onAdd,
  onRemove,
  onNote,
  onSpeak,
  onReset,
  onAway,
}: {
  ledger: Ledger;
  note: string;
  people: { id: string; name: string; hasCode?: boolean; role?: string; added?: boolean }[];
  seatWho: string;
  seatCode: string;
  addName: string;
  addRole: string;
  seatsUsed: number;
  seatsIncluded: number;
  onSeatWho: (value: string) => void;
  onSeatCode: (value: string) => void;
  onAddName: (value: string) => void;
  onAddRole: (value: string) => void;
  onGive: () => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  onNote: (value: string) => void;
  onSpeak: () => void;
  onReset: () => void;
  onAway: () => void;
}) {
  const canRead = ledger.role === "chairman";
  return (
    <>
      <p className="seat-copy">
        {canRead
          ? "The file is sealed. A copied file cannot be read. An officer is not sent a witness note. Restoring the sample does not erase what was decided. Pay or No is checked on the server, not in the browser."
          : "A witness note stores no name. You will get a receipt. You will not be able to read it back. You cannot restore the sample."}
      </p>
      <textarea value={note} onChange={(event) => onNote(event.target.value)} placeholder="What did you see, and who benefited?" aria-label="Witness note" />
      <div className="actions">
        <button type="button" className="primary" onClick={onSpeak}>
          File note
        </button>
        {canRead ? (
          <button type="button" className="ghost" onClick={onReset}>
            Restore sample
          </button>
        ) : null}
        {canRead ? (
          <button type="button" onClick={onAway}>
            Add the device kept away from the house
          </button>
        ) : null}
      </div>
      {canRead ? <RecoveryPanel /> : null}
      {canRead ? <RegistryPanel /> : null}
      {canRead ? <CeoCodePanel /> : null}
      {canRead ? <OwnerAccessPanel /> : null}
      {canRead ? (
        <div className="actions">
          <p>Add the next person to the company that is open. They take finance, procurement, site, the gate, or witness. They are not a second owner. {seatsUsed} of {seatsIncluded} chairs are in use here. This code does not open another company.</p>
          <input className="counter" value={addName} onChange={(event) => onAddName(event.target.value)} placeholder="Full name" aria-label="Name of the person to add" />
          <select value={addRole} onChange={(event) => onAddRole(event.target.value)} aria-label="Chair for the new person">
            <option value="finance">Finance</option>
            <option value="procurement">Procurement</option>
            <option value="site">Site</option>
            <option value="counter">Gate counter</option>
            <option value="witness">Witness</option>
          </select>
          <button type="button" className="primary" onClick={onAdd}>
            Add this person
          </button>
          {people.filter((item) => item.added).map((item) => (
            <p key={item.id}>
              {item.name}
              {item.role ? ` · ${item.role === "counter" ? "gate" : item.role}` : ""}
              <button type="button" onClick={() => onRemove(item.id)}>
                Remove
              </button>
            </p>
          ))}
          <p>Give each person a code. It is not stored anywhere in the system. An officer cannot set one.</p>
          <select value={seatWho} onChange={(event) => onSeatWho(event.target.value)} aria-label="Person receiving a code">
            {people.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.hasCode ? " — has a code" : " — no code yet"}
              </option>
            ))}
          </select>
          <PasswordInput
            className="counter"
            
            value={seatCode}
            onChange={(event) => onSeatCode(event.target.value)}
            placeholder="New code"
            aria-label="New code"
          />
          <button type="button" className="primary" onClick={onGive}>
            Set this code
          </button>
        </div>
      ) : null}
      {canRead ? (
        <div className="list" style={{ marginTop: 16 }}>
          {ledger.reports.map((report) => (
            <article key={report.id} className="note">
              <strong>
                {report.receipt} · {report.at}
              </strong>
              <p>{report.body}</p>
            </article>
          ))}
        </div>
      ) : (
        <p className="muted">{ledger.reports.length} sealed note{ledger.reports.length === 1 ? "" : "s"} on file.</p>
      )}
      <div className="section-title">
        <h3>Record</h3>
      </div>
      <ol className="audit">
        {ledger.audit.map((item) => (
          <li key={item.id}>
            <time dateTime={item.at}>{item.at}</time>
            <span className={`tone-${item.tone}`}>
              <strong>{item.actor}. </strong>
              {item.text}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}
