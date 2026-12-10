"use client";
import { LABELS, type Label } from "@/lib/classify";
import { useCallback, useEffect, useRef, useState } from "react";

type Finding = { label: Label; rule: string; severity: string; subjectType: string; subjectId: string; detail: string; caseId: string | null };
type Note = { author: string; body: string; at: string };
type Case = { label: Label; id: string; rule: string; title: string; state: string; outcome: string | null; closeReason: string | null; openedBy: string; mineOpened: boolean; notes: Note[] };

const RULE: Record<string, string> = {
  worker_paid_to_supplier_account: "Worker paid into a supplier's account",
  paid_after_leaving: "Paid after leaving",
  leaver_account_reused: "A leaver's account given to someone new",
  declared_link_paid: "Supplier with a declared staff link was paid",
  paid_to_new_account: "Large payment to a newly verified account",
  count_came_up_short: "Stock count came up short",
  asset_without_invoice: "Large asset registered with no invoice",
  heat_number_reused: "Same heat number on certificates from different suppliers",
  casual_account_matches: "Casual worker paid into a staff or supplier account",
  casual_sheet_spike: "Crew sheet far larger than the usual",
  hire_paid_over_certified: "Paid for a hire beyond the days confirmed on site and certified",
  stock_short_on_delivery: "Stock arrived short on a trip",
  duplicate_worker_name: "Probably the same person on the staff list twice",
  count_short_repeatedly: "The same item keeps coming up a little short",
  trip_seal_broken: "Delivery seal was broken",
  assets_without_invoice_many: "Several assets registered with no invoice",
};
const OUTCOME: Record<string, string> = { confirmed: "Confirmed", explained: "Explained", no_action: "No action needed" };

export default function Panel() {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [cases, setCases] = useState<Case[] | null>(null);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState("explained");
  const [why, setWhy] = useState("");
  const [pasted, setPasted] = useState("");
  const [receiptText, setReceiptText] = useState("");
  const [anchorNote, setAnchorNote] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/investigations", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setCases([]);
        return;
      }
      setFindings(data.findings); setCases(data.cases); setCan(data.permissions);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(body: Record<string, unknown>, done: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/investigations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setNote(""); setWhy(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function sealReceipt() {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/anchor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "seal" }) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was signed.");
        return;
      }
      if (!data.receipt) {
        setNotice("The receipt did not come back. Nothing was copied.");
        return;
      }
      setReceiptText(JSON.stringify(data.receipt, null, 2));
      setAnchorNote(String(data.note ?? ""));
    } catch {
      setNotice("The signal is slow. Nothing was signed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function checkReceipt() {
    if (busy.current) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(pasted);
    } catch {
      setNotice("That is not a receipt. Paste the whole receipt.");
      return;
    }
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/anchor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "check", receipt: parsed }) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That receipt could not be checked.");
        return;
      }
      setNotice(String(data.note ?? ""));
    } catch {
      setNotice("The signal is slow. The receipt was not compared. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function copyReceipt() {
    try {
      await navigator.clipboard.writeText(receiptText);
      setNotice("Copied. Keep it somewhere this database cannot change.");
    } catch {
      setNotice("Copy failed. Select the receipt and copy it yourself.");
    }
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;
  const when = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("audit.read") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Findings to look at</h2>
          {findings.length === 0 ? <p>Nothing right now.</p> : findings.map((f) => {
            const key = f.rule + f.subjectId;
            return (
              <div key={key} style={card}>
                <b>{RULE[f.rule] ?? f.rule}</b> ({f.severity}) <span title={`${LABELS[f.label].means} It does not mean: ${LABELS[f.label].notMeans}`} style={{ border: "1px solid currentColor", borderRadius: 4, padding: "0 6px", fontSize: 12 }}>{LABELS[f.label].name}</span>
                <div>{f.detail}.</div>
                {f.caseId ? <div>A case is open for this.</div> : can.includes("case.open") ? (
                  open === "new:" + key ? (
                    <form onSubmit={(event) => { event.preventDefault(); void run({ action: "open", rule: f.rule, subjectType: f.subjectType, subjectId: f.subjectId, title: RULE[f.rule] ?? f.rule, note }, "Case opened."); }}>
                      <input style={field} placeholder="What will you check first?" value={note} onChange={(event) => setNote(event.target.value)} maxLength={600} />
                      <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Open the case"}</button>
                    </form>
                  ) : <button style={button} type="button" onClick={() => setOpen("new:" + key)}>Open a case</button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {can.includes("audit.read") ? (
        <div style={card}>
          <h2 style={{ fontSize: 18 }}>Audit receipt</h2>
          <p>This signs the latest audit entry with a key the database does not hold. Keep the receipt outside this system. Checking an old receipt later shows whether that entry was rewritten. It does not cover entries made after it.</p>
          <button style={button} type="button" disabled={sending} onClick={() => void sealReceipt()}>{sending ? "Working..." : "Sign a receipt of the chain now"}</button>
          {anchorNote ? <p>{anchorNote}</p> : null}
          {receiptText ? (
            <>
              <textarea style={{ ...field, minHeight: 140, fontFamily: "ui-monospace, monospace", fontSize: 13 }} readOnly value={receiptText} />
              <button style={button} type="button" onClick={() => void copyReceipt()}>Copy the receipt</button>
            </>
          ) : null}
          <h3 style={{ fontSize: 16 }}>Check a receipt you kept</h3>
          <textarea style={{ ...field, minHeight: 100, fontFamily: "ui-monospace, monospace", fontSize: 13 }} value={pasted} onChange={(event) => setPasted(event.target.value)} placeholder="Paste a receipt" />
          <button style={button} type="button" disabled={sending || !pasted.trim()} onClick={() => void checkReceipt()}>{sending ? "Working..." : "Check this receipt"}</button>
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Cases</h2>
      {cases === null ? <p>Loading...</p> : cases.length === 0 ? <p>None yet.</p> : cases.map((c) => (
        <div key={c.id} style={card}>
          <b>{c.title}</b> <span title={`${LABELS[c.label].means} It does not mean: ${LABELS[c.label].notMeans}`} style={{ border: "1px solid currentColor", borderRadius: 4, padding: "0 6px", fontSize: 12 }}>{LABELS[c.label].name}</span>
          <div>{c.state === "OPEN" ? "Open" : `Closed: ${OUTCOME[c.outcome ?? ""] ?? c.outcome}`}. Opened by {c.mineOpened ? "you" : c.openedBy}.</div>
          {c.closeReason ? <div>Decision: {c.closeReason}</div> : null}
          {c.notes.map((n, i) => <div key={i} style={{ marginTop: 8 }}><small>{n.author}, {when(n.at)}</small><div>{n.body}</div></div>)}

          {c.state === "OPEN" && can.includes("case.open") ? (
            open === "note:" + c.id ? (
              <form onSubmit={(event) => { event.preventDefault(); void run({ action: "note", id: c.id, body: note }, "Note added."); }}>
                <input style={field} placeholder="What did you find?" value={note} onChange={(event) => setNote(event.target.value)} maxLength={600} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Add the note"}</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen("note:" + c.id)}>Add a note</button>
          ) : null}

          {c.state === "OPEN" && can.includes("case.close") && !c.mineOpened ? (
            open === "close:" + c.id ? (
              <div>
                <select style={field} value={outcome} onChange={(event) => setOutcome(event.target.value)}>
                  <option value="confirmed">Confirmed: it was wrong</option>
                  <option value="explained">Explained: there is a good reason</option>
                  <option value="no_action">No action needed</option>
                </select>
                <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "close", id: c.id, outcome, reason: why }, "Case closed.")}>Close the case</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("close:" + c.id)}>Decide the outcome</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
