"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Go from "../go";

type Order = { id: string; description: string; supplier: string; amountMinor: number; received: number | null };
type Pay = { id: string; state: string; reasons: string[]; amountMinor: number; reference: string | null; requestedByMe: boolean; approvedByMe: boolean; instructedByMe: boolean; resolution?: string | null };
type Invoice = { id: string; invoiceNo: string; description: string; supplier: string; quantity: number; amountMinor: number; state: string; reasons: string[]; byMe: boolean; payment: Pay | null };

const MATCH: Record<string, string> = {
  goods_not_received: "the goods are not received yet",
  invoiced_quantity_above_received: "more units invoiced than were received",
  invoiced_quantity_above_ordered: "more units invoiced than were ordered",
  invoiced_price_above_order: "the price per unit is above the order",
  invoiced_amount_above_order: "the total is above the order",
  account_differs_from_verified_account: "the bank account on the invoice is not the verified account",
};
const HOLD: Record<string, string> = { invoice_exception: "the invoice did not match", bank_account_recently_changed: "the supplier's account is new", owner_review_amount: "the amount is large" };
const INVOICE: Record<string, string> = { SUBMITTED: "Waiting to be matched", MATCHED: "Matched: the order, the goods and the invoice agree", EXCEPTION: "Did not match" };
const PAY: Record<string, string> = {
  PENDING_APPROVAL: "Payment requested, waiting for approval", HELD: "Held for the owner", APPROVED: "Approved, waiting to be instructed", REJECTED: "Payment rejected",
  INSTRUCTED: "Instructed, waiting for the bank reference", SUBMITTED: "Sent to the bank, waiting for the bank's confirmation", CONFIRMED: "Bank confirmed, waiting to be reconciled",
  CONFIRMATION_MISMATCH: "The bank's figures did not match. Do not treat this as paid", RECONCILED: "Paid and reconciled",
};
const RESOLUTION_WORDS: Record<string, string> = { statement_misread: "The statement was misread", bank_corrected: "The bank corrected its mistake", money_returned: "The money was returned", loss_recorded: "A loss was recorded", other_explained: "Explained another way" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

export default function Panel() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [rail, setRail] = useState<{ mode: string; label: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [no, setNo] = useState("");
  const [qty, setQty] = useState("");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState("");
  const [outcome, setOutcome] = useState("other_explained");
  const [finding, setFinding] = useState("");
  const [why, setWhy] = useState("");
  const [ref, setRef] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/payables", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setOrders([]);
        return;
      }
      setOrders(data.orders);
      setInvoices(data.invoices);
      setCan(data.permissions);
      setRail(data.rail ?? null);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(job: () => Promise<Response>, done: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await job();
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      const state = data.state as string | undefined;
      setNotice(state === "HELD" ? "Payment requested and held for the owner. The owner decides on the Held payments screen." : state === "CONFIRMATION_MISMATCH" ? "The bank's figures did not match the instruction. This is NOT treated as paid." : done);
      setNo(""); setQty(""); setAmount(""); setAccount(""); setWhy(""); setRef(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/payables", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("invoice.submit") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Orders received, waiting for an invoice</h2>
          {orders === null ? <p>Loading...</p> : orders.length === 0 ? <p>None right now.</p> : orders.map((o) => (
            <div key={o.id} style={card}>
              <b>{o.description}</b>
              <div>{o.supplier}, ordered for {naira(o.amountMinor)}. Verified count {o.received ?? "not recorded"}.</div>
              {open === o.id ? (
                <form onSubmit={(event) => {
                  event.preventDefault();
                  const file = (event.currentTarget.elements.namedItem("file") as HTMLInputElement).files?.[0];
                  if (!file) { setNotice("Attach the supplier's invoice."); return; }
                  const form = new FormData();
                  form.set("file", file); form.set("order", o.id); form.set("invoiceNo", no); form.set("quantity", qty); form.set("naira", amount); form.set("accountNo", account);
                  void run(() => fetch("/api/core/payables", { method: "POST", body: form }), "Invoice recorded. A different person must match it.");
                }}>
                  <input style={field} placeholder="Invoice number" value={no} onChange={(event) => setNo(event.target.value)} maxLength={60} />
                  <input style={field} placeholder="Units invoiced" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                  <input style={field} placeholder="Invoiced total in naira" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                  <input style={field} placeholder="Bank account number on the invoice" inputMode="numeric" value={account} onChange={(event) => setAccount(event.target.value)} maxLength={20} />
                  <label>The supplier's invoice (PDF, JPG or PNG, under 2.5 MB)<input style={field} name="file" type="file" accept="application/pdf,image/jpeg,image/png" /></label>
                  <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record invoice"}</button>
                  <button style={button} type="button" onClick={() => setOpen(null)}>Close</button>
                </form>
              ) : <button style={button} type="button" onClick={() => setOpen(o.id)}>Record an invoice</button>}
            </div>
          ))}
        </div>
      ) : null}

      {rail ? <p role="status" style={{ border: "1px solid currentColor", borderRadius: 8, padding: 10, margin: "12px 0", fontSize: 14 }}><b>{rail.mode === "simulated" ? "Simulated bank" : rail.mode === "live" ? "Bank connected" : "No bank connected"}.</b> {rail.label}</p> : null}
      <h2 style={{ fontSize: 18 }}>Invoices</h2>
      {invoices.length === 0 ? <p>None yet.</p> : invoices.map((i) => {
        const p = i.payment;
        const mine = p ? p.requestedByMe || p.approvedByMe || p.instructedByMe : false;
        return (
          <div key={i.id} style={card}>
            <div><b>Invoice {i.invoiceNo}</b>: {i.description}</div>
            <div>{i.supplier}, {i.quantity} units, {naira(i.amountMinor)}. Recorded by {i.byMe ? "you" : "someone else"}.</div>
            <div>{INVOICE[i.state] ?? i.state}{i.reasons.length ? `: ${i.reasons.map((r) => MATCH[r] ?? r).join("; ")}` : ""}</div>
            {p ? <div><b>{PAY[p.state] ?? p.state}</b>{p.reasons.length ? ` (${p.reasons.map((r) => HOLD[r] ?? r).join("; ")})` : ""}{p.reference ? `. Bank reference ${p.reference}` : ""}</div> : null}
            {p?.state === "HELD" ? <div><Go href="/held-payments">Open the Held payments screen</Go></div> : null}

            {i.state === "SUBMITTED" && can.includes("invoice.match") && !i.byMe ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "match", invoice: i.id }), "Match done.")}>Match this invoice</button>
            ) : null}
            {!p && i.state !== "SUBMITTED" && can.includes("payment.request") && !i.byMe ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "request", invoice: i.id }), "Payment requested. A different person must approve it.")}>Request payment</button>
            ) : null}

            {p && (p.state === "PENDING_APPROVAL" || p.state === "HELD") && can.includes("payment.approve") && !p.requestedByMe ? (
              open === p.id ? (
                <div>
                  <input style={field} placeholder="Why (at least 5 characters)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "approve", payment: p.id, reason: why }), "Payment approved.")}>Approve</button>
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "reject", payment: p.id, reason: why }), "Payment rejected.")}>Reject</button>
                </div>
              ) : <button style={button} type="button" onClick={() => setOpen(p.id)}>Decide</button>
            ) : null}

            {p?.state === "APPROVED" && can.includes("payment.instruct") && !p.requestedByMe && !p.approvedByMe ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "instruct", payment: p.id }), "Payment instructed.")}>Instruct this payment</button>
            ) : null}

            {p?.state === "INSTRUCTED" && can.includes("payment.instruct") && !p.requestedByMe && !p.approvedByMe && rail && rail.mode !== "manual" ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "send", payment: p.id }), rail.mode === "simulated" ? "Sent through the simulated bank." : "Sent to the bank.")}>
                {rail.mode === "simulated" ? "Send through the simulated bank" : "Send to the bank"}
              </button>
            ) : null}
            {p?.state === "INSTRUCTED" && can.includes("payment.instruct") && !p.requestedByMe && !p.approvedByMe && rail?.mode === "manual" ? (
              <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "bank", payment: p.id, reference: ref }), "Bank reference recorded."); }}>
                <input style={field} placeholder="The bank's transfer reference" value={ref} onChange={(event) => setRef(event.target.value)} maxLength={60} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the bank reference"}</button>
              </form>
            ) : null}

            {p?.state === "SUBMITTED" && can.includes("payment.confirm") && !mine && rail && rail.mode !== "manual" ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "confirm-from-bank", payment: p.id }), "Confirmed from the bank's figures.")}>
                {rail.mode === "simulated" ? "Read the simulated bank's confirmation" : "Read the bank's confirmation"}
              </button>
            ) : null}
            {p?.state === "SUBMITTED" && can.includes("payment.confirm") && !mine && rail?.mode === "manual" ? (
              <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "confirm", payment: p.id, naira: amount, accountNo: account }), "Bank confirmation recorded."); }}>
                <input style={field} placeholder="Amount the bank statement shows, in naira" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                <input style={field} placeholder="Account number the statement shows" inputMode="numeric" value={account} onChange={(event) => setAccount(event.target.value)} maxLength={20} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Confirm from the bank statement"}</button>
              </form>
            ) : null}

            {p?.state === "CONFIRMATION_MISMATCH" && p.resolution ? (
              <p style={{ margin: "8px 0 0" }}>Looked into by the owner: {RESOLUTION_WORDS[p.resolution] ?? p.resolution}. It is still not counted as paid.</p>
            ) : null}
            {p?.state === "CONFIRMATION_MISMATCH" && !p.resolution && can.includes("payment.mismatch_resolve") && !p.instructedByMe ? (
              <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "resolve", payment: p.id, outcome, note: finding }), "Written down. The payment is still not counted as paid."); }}>
                <select style={field} value={outcome} onChange={(event) => setOutcome(event.target.value)}>
                  {Object.entries(RESOLUTION_WORDS).map(([key, words]) => <option key={key} value={key}>{words}</option>)}
                </select>
                <textarea style={field} placeholder="What you found and what was done (at least 20 characters)" value={finding} onChange={(event) => setFinding(event.target.value)} rows={3} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Write down what was found"}</button>
              </form>
            ) : null}

            {p?.state === "CONFIRMED" && can.includes("payment.reconcile") && !mine ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "reconcile", payment: p.id }), "Reconciled. The order is closed.")}>Reconcile this payment</button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
