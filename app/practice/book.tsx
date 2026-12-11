"use client";

import { useState } from "react";

/**
 * A rehearsal of the company's payment desk. The bills are made up and live only in this page's memory.
 * The seats, the chain and the refusals use the same words and the same order as the real desk (lib/practice.test.ts
 * checks that the wording has not drifted from it). Nothing here is sent, saved or read from a company.
 */

type Seat = "procurement" | "counter" | "finance" | "chairman";
type Link = { label: string; state: "done" | "broken" | "paper" | "waiting"; detail: string };
type Bill = {
  id: string;
  vendor: string;
  what: string;
  amount: number;
  /** What the owner's rules add up. Two bills from one vendor in a morning are one amount. */
  ruleAmount: number;
  shown: string;
  asked: string;
  officer: boolean;
  hard: boolean;
  counted: boolean;
  chain: (counted: boolean, decided: Decision | null) => Link[];
  lesson: string;
};
type Decision = "released" | "refused";

const LINE = 5_000_000;

const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

const SEATS: { id: Seat; label: string; person: string; limit: string }[] = [
  { id: "procurement", label: "Procurement", person: "Chinedu Okoro, head of procurement", limit: "You can request. You cannot release. Vendors tied to your family stay frozen." },
  { id: "counter", label: "Gate counter", person: "A gate counter on the owner's list", limit: "You count what arrived, under your own name. You cannot request or release money, and nobody can file a count for you." },
  { id: "finance", label: "Finance", person: "Amaka Briggs, finance controller", limit: "You may release a junior’s bill under the line. You cannot release an officer’s bill. You are one of them." },
  { id: "chairman", label: "Chairman", person: "The owner", limit: "You are the owner. Officers can all sign an officer’s bill. Those signatures are one hand. Yours is the other. An override stays in the record." },
];

function gateLink(counted: boolean): Link {
  return counted
    ? { label: "Counted at the gate", state: "done", detail: "A gate counter on the owner's list counted it." }
    : { label: "Counted at the gate", state: "broken", detail: "Nothing at the gate has been counted by someone on the owner's list." };
}

function ownerLink(officer: boolean, decided: Decision | null): Link {
  if (decided === "released") return { label: "Owner", state: "done", detail: "Released. The chain closed here, not on paper." };
  if (decided === "refused") return { label: "Owner", state: "broken", detail: "Refused. The money stays." };
  return {
    label: "Owner",
    state: "waiting",
    detail: officer ? "The chain stops here until the owner sees it." : "Finance can close a junior bill only after the gate is a real count.",
  };
}

const officerLink = (officer: boolean): Link =>
  officer
    ? { label: "Officer signatures", state: "paper", detail: "The officers can all sign. Those signatures are one hand. They do not close the chain." }
    : { label: "Officer signatures", state: "done", detail: "A junior raised this. No officer’s signature is standing in for the payment." };

/** Made-up bills. They are not stored, not sent, and not read from any company. */
const BILLS: Bill[] = [
  {
    id: "b1",
    vendor: "Eze Fuel Supply",
    what: "Diesel for the generators",
    amount: 4_200_000,
    ruleAmount: 4_200_000,
    shown: naira(4_200_000),
    asked: "Ngozi Eze, store clerk",
    officer: false,
    hard: false,
    counted: false,
    lesson: "A junior’s bill under the line needs two different hands: someone to count it at the gate, and finance to release it.",
    chain: (counted, decided) => [
      { label: "Raised", state: "done", detail: "Ngozi Eze asked for this." },
      { label: "Ordered", state: "done", detail: "PO-1042 matches the invoice." },
      gateLink(counted),
      { label: "A real company", state: "done", detail: "The vendor has papers and an account in its own name." },
      officerLink(false),
      ownerLink(false, decided),
    ],
  },
  {
    id: "b2",
    vendor: "Delta Pipe & Fittings",
    what: "Pipe fittings",
    amount: 6_800_000,
    ruleAmount: 6_800_000,
    shown: naira(6_800_000),
    asked: "Chinedu Okoro, head of procurement (an officer)",
    officer: true,
    hard: false,
    counted: true,
    lesson: "An officer’s own bill goes to the owner. The invoice is above its order, so the owner sees the gap before anything leaves.",
    chain: (counted, decided) => [
      { label: "Raised", state: "done", detail: "Chinedu Okoro, an officer, asked for this." },
      { label: "Ordered", state: "broken", detail: `The order was ${naira(5_200_000)}. The invoice is ${naira(6_800_000)}.` },
      gateLink(counted),
      { label: "A real company", state: "done", detail: "The vendor has papers." },
      officerLink(true),
      ownerLink(true, decided),
    ],
  },
  {
    id: "b3",
    vendor: "Marsh Site Services",
    what: "Site clearing, part 1 and part 2",
    amount: 2_700_000,
    ruleAmount: 5_400_000,
    shown: `${naira(2_700_000)} + ${naira(2_700_000)}`,
    asked: "Ngozi Eze, store clerk. Two bills, same morning, same vendor",
    officer: false,
    hard: false,
    counted: true,
    lesson: "Splitting a bill to stay under the line is a common trick. The book adds the two up, and the total goes to the owner.",
    chain: (counted, decided) => [
      { label: "Raised", state: "done", detail: "Ngozi Eze asked for both, the same morning." },
      { label: "Ordered", state: "done", detail: "Each bill matches an order." },
      gateLink(counted),
      { label: "A real company", state: "done", detail: "The vendor has papers." },
      { label: "Officer signatures", state: "done", detail: "Each bill is under the line on its own. Together they are not." },
      ownerLink(false, decided),
    ],
  },
  {
    id: "b4",
    vendor: "Okoro Cement Trading",
    what: "Cement, 600 bags",
    amount: 3_100_000,
    ruleAmount: 3_100_000,
    shown: naira(3_100_000),
    asked: "Chinedu Okoro, head of procurement (an officer)",
    officer: true,
    hard: true,
    counted: false,
    lesson: "A vendor tied to a staff member is a hard stop. Only the owner can override, and the override is kept with the reason.",
    chain: (counted, decided) => [
      { label: "Raised", state: "done", detail: "Chinedu Okoro, an officer, asked for this." },
      { label: "Ordered", state: "done", detail: "There is a purchase order for the same amount." },
      gateLink(counted),
      { label: "A real company", state: "broken", detail: "The vendor's bank account is the same as an account on the staff list. The vendor is frozen." },
      officerLink(true),
      ownerLink(true, decided),
    ],
  },
];

/** The same order of checks as the real desk. The first one that applies is the answer. */
function releaseBlock(bill: Bill, seat: Seat, counted: boolean, decided: Decision | null): string | null {
  if (decided) return "Already decided.";
  if (seat === "procurement") return "Procurement cannot release money. A different seat holds the second key.";
  if (seat === "counter") return "This seat does not release money.";
  if (!counted) return "Nobody outside the bosses has counted this. Pay does not invent a count.";
  if (bill.officer && seat !== "chairman") {
    return `Chinedu Okoro is an officer. The other officers can all sign beside them. That is still one hand. Only the owner releases this.`;
  }
  if (bill.hard && seat !== "chairman") return "Hard stop. Only the chairman can override, and the override is kept.";
  if (bill.ruleAmount >= LINE && seat !== "chairman") return `Over ${naira(LINE)}. This needs the chairman’s key.`;
  return null;
}

function statusOf(bill: Bill, counted: boolean, decided: Decision | null): { label: string; tone: string } {
  if (decided === "released") return { label: "Released", tone: "ready" };
  if (decided === "refused") return { label: "Refused", tone: "" };
  if (bill.hard) return { label: "Hard stop", tone: "hard" };
  if (!counted) return { label: "Needs proof", tone: "proof" };
  if (bill.officer || bill.ruleAmount >= LINE) return { label: "Needs the owner", tone: "watch" };
  return { label: "Ready for second key", tone: "ready" };
}

const MARK: Record<Link["state"], string> = { done: "✓", broken: "✕", paper: "▢", waiting: "…" };

export function PracticeBook() {
  const [seat, setSeat] = useState<Seat>("finance");
  const [open, setOpen] = useState<string | null>("b1");
  const [counted, setCounted] = useState<Record<string, boolean>>(() => Object.fromEntries(BILLS.map((bill) => [bill.id, bill.counted])));
  const [decided, setDecided] = useState<Record<string, Decision>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [record, setRecord] = useState<string[]>([]);
  const [notice, setNotice] = useState<string>("");

  const me = SEATS.find((item) => item.id === seat) ?? SEATS[2];
  const done = Object.keys(decided).length;

  function note(text: string) {
    setRecord((now) => [text, ...now]);
  }

  function count(bill: Bill) {
    if (seat !== "counter" && seat !== "chairman") {
      setNotice("Only a gate counter files a count, under their own name. Only the owner can replace a count that does not stand.");
      return;
    }
    setNotice("");
    setCounted((now) => ({ ...now, [bill.id]: true }));
    note(`${me.label} counted what arrived for ${bill.vendor}. The count is under their own name.`);
  }

  function release(bill: Bill) {
    const why = releaseBlock(bill, seat, counted[bill.id], decided[bill.id] ?? null);
    if (why) {
      setNotice(why);
      return;
    }
    setNotice("");
    setDecided((now) => ({ ...now, [bill.id]: "released" }));
    note(bill.hard ? `The owner overrode a hard stop and released ${bill.vendor}. Reason kept: “${(reasons[bill.id] ?? "").trim()}”` : `${me.label} released ${bill.vendor}, ${bill.shown}.`);
  }

  function refuse(bill: Bill) {
    if (decided[bill.id]) {
      setNotice("Already decided.");
      return;
    }
    if (seat !== "chairman" && seat !== "finance") {
      setNotice("Only finance or the owner can refuse a payment.");
      return;
    }
    setNotice("");
    setDecided((now) => ({ ...now, [bill.id]: "refused" }));
    note(`${me.label} refused ${bill.vendor}, ${bill.shown}. The money stays.`);
  }

  function again() {
    setCounted(Object.fromEntries(BILLS.map((bill) => [bill.id, bill.counted])));
    setDecided({});
    setReasons({});
    setRecord([]);
    setNotice("");
  }

  return (
    <section className="reg-card prac-card" aria-label="Practice desk">
      <p className="reg-hint">Practice only. Nothing here is saved, sent or read from a company.</p>

      <div className="prac-how">
        <strong>How a bill moves inside the company</strong>
        <ol>
          <li>Someone asks for a payment. That seat can request. It cannot release.</li>
          <li>Someone on the owner's list counts what arrived at the gate. Pay does not invent a count.</li>
          <li>The book checks the order, the vendor and the family list, and adds up bills split to stay under the line.</li>
          <li>A second, different hand releases it: finance for a junior’s bill under the line, the owner for everything else.</li>
          <li>Every step is written to the record. An override is kept with the reason.</li>
        </ol>
      </div>

      <div className="prac-seat">
        <label htmlFor="prac-seat">Sit in this seat</label>
        <select id="prac-seat" value={seat} onChange={(event) => { setSeat(event.target.value as Seat); setNotice(""); }}>
          {SEATS.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
        <p className="reg-hint">{me.person}. {me.limit}</p>
        <p className="reg-hint">The owner's line in this practice company is {naira(LINE)}.</p>
      </div>

      <p className="reg-hint">{done} of {BILLS.length} decided. Try the same bill from more than one seat.</p>

      {BILLS.map((bill) => {
        const isOpen = open === bill.id;
        const result = decided[bill.id] ?? null;
        const got = counted[bill.id];
        const status = statusOf(bill, got, result);
        const block = releaseBlock(bill, seat, got, result);
        const reason = reasons[bill.id] ?? "";
        const needsReason = bill.hard && seat === "chairman" && !block;
        return (
          <div key={bill.id} className="prac-bill">
            <button type="button" className="prac-head" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : bill.id); setNotice(""); }}>
              <span>
                <strong>{bill.vendor}</strong>
                <small>{bill.what}</small>
              </span>
              <span className="prac-amount">{seat === "counter" ? "Amount hidden" : bill.shown}</span>
            </button>
            {isOpen ? (
              <div className="prac-body">
                <div className="tags">
                  <span className={`tag ${status.tone}`}>{status.label}</span>
                </div>
                <p className="reg-hint">Requested by {bill.asked}.{seat === "counter" ? " A gate counter does not see the amount." : ""}</p>
                <ul className="prac-checks">
                  {bill.chain(got, result).map((link) => (
                    <li key={link.label} className={link.state === "done" ? "prac-ok" : link.state === "broken" ? "prac-bad" : "prac-wait"}>
                      <span aria-hidden="true">{MARK[link.state]}</span>
                      <span><strong>{link.label}.</strong> {link.detail}</span>
                    </li>
                  ))}
                </ul>
                {block && !result ? <p className="block-note">{block}</p> : null}
                {result ? (
                  <p className="prac-result" role="status">{bill.lesson}</p>
                ) : (
                  <>
                    {needsReason ? (
                      <textarea
                        value={reason}
                        onChange={(event) => setReasons((now) => ({ ...now, [bill.id]: event.target.value }))}
                        placeholder="Why this override is worth the record, at least 20 characters"
                        aria-label="Reason"
                      />
                    ) : null}
                    <div className="prac-actions">
                      <button type="button" className="primary" onClick={() => release(bill)} disabled={Boolean(block) || (needsReason && reason.trim().length < 20)}>
                        {bill.hard && seat === "chairman" && !block ? "Override and release" : "Release"}
                      </button>
                      <button type="button" className="warn" onClick={() => refuse(bill)}>Refuse</button>
                      {!got ? <button type="button" onClick={() => count(bill)}>Count what arrived</button> : null}
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        );
      })}

      {notice ? <p className="reg-error" role="status">{notice}</p> : null}

      <div className="prac-record">
        <strong>The record (practice, not saved)</strong>
        {record.length === 0 ? <p className="reg-hint">Nothing yet. Every count, release and refusal would be written here.</p> : (
          <ul>
            {record.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
          </ul>
        )}
      </div>

      {done === BILLS.length ? (
        <p className="prac-result" role="status">All four are decided. Your own company starts with no sample bills once the owner approves it.</p>
      ) : null}
      <button type="button" className="quiet-link" onClick={again}>Start the practice again</button>
    </section>
  );
}
