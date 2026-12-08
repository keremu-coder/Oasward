"use client";
import ScanNote from "../scan-note";
import { useCallback, useEffect, useRef, useState } from "react";

type Quotation = { id: string; supplierId: string; supplier: string; amountMinor: number; validUntil: string };
type Ready = { id: string; description: string; amountMinor: number; quotations: Quotation[] };
type Doc = { id: string; state: string; scan?: string; by: string; mine: boolean };
type Delivery = { id: string; state: string; expectedQty: number; expectedOn: string; vehicle: string | null; verifiedQty: number | null; receivedQty: number | null; docs: Doc[] };
type Order = { id: string; description: string; supplier: string; amountMinor: number; state: string; by: string; mine: boolean; reason: string | null; soleSource: string | null; delivery: Delivery | null; orderedQty: number | null; postedQty: number };

const ORDER: Record<string, string> = { PENDING_APPROVAL: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected", RECEIVED: "Goods received", CLOSED: "Paid and closed", CANCELLED: "Cancelled" };
const DELIVERY: Record<string, string> = { AUTHORIZED: "Delivery authorized, waiting at the gate", ARRIVED: "Arrived at the gate, waiting for the count", VERIFIED: "Count verified, waiting for the store", RECEIVED: "Received into the store" };
const DOC: Record<string, string> = { SUBMITTED: "waiting to be checked", VALIDATED: "being checked", INDEPENDENTLY_VERIFIED: "checked", ACCEPTED: "accepted", REJECTED: "rejected" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

export default function Panel() {
  const [ready, setReady] = useState<Ready[] | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [quote, setQuote] = useState("");
  const [amount, setAmount] = useState("");
  const [sole, setSole] = useState("");
  const [why, setWhy] = useState("");
  const [qty, setQty] = useState("");
  const [orderQty, setOrderQty] = useState("");
  const [on, setOn] = useState("");
  const [carrier, setCarrier] = useState("");
  const [vehicle, setVehicle] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/orders", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setReady([]);
        return;
      }
      setReady(data.ready);
      setOrders(data.orders);
      setCan(data.permissions);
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
      setNotice(done);
      setAmount(""); setSole(""); setWhy(""); setQty(""); setOn(""); setCarrier(""); setVehicle(""); setQuote(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const [gatePhoto, setGatePhoto] = useState<File | null>(null);
  async function recordGate(delivery: string) {
    if (!gatePhoto) { setNotice("Take a photo of the offloaded goods first."); return; }
    const form = new FormData();
    form.set("file", gatePhoto); form.set("type", "inspection"); form.set("subjectType", "delivery"); form.set("subjectRef", delivery);
    await run(async () => {
      const up = await fetch("/api/core/evidence", { method: "POST", body: form });
      if (!up.ok) return up;
      const filed = await up.clone().json().catch(() => ({}));
      return post({ action: "gate", delivery, vehicle, photo: filed.id });
    }, "Arrival recorded.");
    setGatePhoto(null);
  }
  const put = (body: Record<string, unknown>) => fetch("/api/core/evidence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  function uploadCount(delivery: string, file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file); form.set("type", "physical_measurement"); form.set("subjectType", "delivery"); form.set("subjectRef", delivery);
    void run(() => fetch("/api/core/evidence", { method: "POST", body: form }), "Count sheet uploaded. A different person must check it.");
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("po.create") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Approved requests ready to order</h2>
          {ready === null ? <p>Loading...</p> : ready.length === 0 ? <p>None right now.</p> : ready.map((r) => (
            <div key={r.id} style={card}>
              <b>{r.description}</b>
              <div>Approved up to {naira(r.amountMinor)}. {r.quotations.length} quotation{r.quotations.length === 1 ? "" : "s"}.</div>
              {r.quotations.length === 0 ? <p>Record a quotation first, on the Buying screen.</p> : open === r.id ? (
                <form onSubmit={(event) => {
                  event.preventDefault();
                  const chosen = r.quotations.find((item) => item.id === (quote || r.quotations[0].id))!;
                  void run(() => post({ action: "order", requisition: r.id, supplier: chosen.supplierId, quotation: chosen.id, naira: amount, soleReason: sole }), "Order made. A different person must approve it.");
                }}>
                  <select style={field} value={quote || r.quotations[0].id} onChange={(event) => setQuote(event.target.value)}>
                    {r.quotations.map((item) => <option key={item.id} value={item.id}>{item.supplier}, {naira(item.amountMinor)}</option>)}
                  </select>
                  <input style={field} placeholder="Order amount in naira" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                  {r.quotations.length < 3 ? <input style={field} placeholder="Fewer than 3 quotations: write why (20 characters or more)" value={sole} onChange={(event) => setSole(event.target.value)} maxLength={300} /> : null}
                  <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Make the order"}</button>
                  <button style={button} type="button" onClick={() => setOpen(null)}>Close</button>
                </form>
              ) : <button style={button} type="button" onClick={() => setOpen(r.id)}>Make an order</button>}
            </div>
          ))}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Orders</h2>
      {orders.length === 0 ? <p>None yet.</p> : orders.map((o) => {
        const d = o.delivery;
        const accepted = d?.docs.some((x) => x.state === "ACCEPTED");
        return (
          <div key={o.id} style={card}>
            <div><b>{o.description}</b></div>
            <div>{o.supplier}, {naira(o.amountMinor)}. Made by {o.mine ? "you" : o.by}.</div>
            <div>{ORDER[o.state] ?? o.state}{o.reason ? `: ${o.reason}` : ""}</div>
            {o.soleSource ? <div>Fewer than 3 quotations because: {o.soleSource}</div> : null}
            {d ? <div>{DELIVERY[d.state] ?? d.state}. Expected {d.expectedQty} units on {d.expectedOn}.{d.vehicle ? ` Vehicle: ${d.vehicle}.` : ""}{d.verifiedQty !== null ? ` Verified count: ${d.verifiedQty}.` : ""}{d.receivedQty !== null ? ` Store count: ${d.receivedQty}.` : ""}</div> : null}

            {o.state === "PENDING_APPROVAL" && can.includes("po.approve") && !o.mine ? (
              open === o.id ? (
                <div>
                  <input style={field} placeholder="Why (at least 5 characters)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: o.id, decision: "approve", reason: why }), "Approved.")}>Approve</button>
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: o.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
                </div>
              ) : <button style={button} type="button" onClick={() => setOpen(o.id)}>Decide</button>
            ) : null}

            {o.orderedQty !== null ? <div>Whole order: {o.orderedQty} units. In stock so far: {o.postedQty}. Still to come: {Math.max(0, o.orderedQty - o.postedQty)}.</div> : null}

            {o.state === "APPROVED" && (!d || d.state === "RECEIVED") && can.includes("delivery.authorize") && !o.mine ? (
              open === o.id ? (
                <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "authorize", order: o.id, qty, orderQty, expectedOn: on, carrier }), "Delivery authorized."); }}>
                  <input style={field} placeholder={o.orderedQty === null ? "Units in this delivery" : "Units in this delivery (a part of what is still to come)"} inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                  {o.orderedQty === null ? <input style={field} placeholder="Units in the whole order (leave empty if all arrive together)" inputMode="numeric" value={orderQty} onChange={(event) => setOrderQty(event.target.value)} /> : null}
                  <label>Expected on<input style={field} type="date" min={today} value={on} onChange={(event) => setOn(event.target.value)} /></label>
                  <input style={field} placeholder="Carrier (optional)" value={carrier} onChange={(event) => setCarrier(event.target.value)} maxLength={80} />
                  <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : o.orderedQty === null ? "Authorize delivery" : "Authorize the next delivery"}</button>
                </form>
              ) : <button style={button} type="button" onClick={() => setOpen(o.id)}>Authorize delivery</button>
            ) : null}

            {d?.state === "AUTHORIZED" && can.includes("gate.record") ? (
              <form onSubmit={(event) => { event.preventDefault(); void recordGate(d.id); }}>
                <input style={field} placeholder="Vehicle number or waybill" value={vehicle} onChange={(event) => setVehicle(event.target.value)} maxLength={80} />
                <label style={{ display: "block", margin: "8px 0" }}>Photo of the offloaded goods (JPG or PNG, under 2.5 MB)
                  <input style={field} type="file" accept="image/jpeg,image/png" capture="environment" disabled={sending} onChange={(event) => setGatePhoto(event.target.files?.[0] ?? null)} />
                </label>
                <button style={button} type="submit" disabled={sending || !gatePhoto}>{sending ? "Working..." : "Record arrival at the gate"}</button>
              </form>
            ) : null}

            {d?.state === "ARRIVED" ? (
              <div>
                {d.docs.map((x) => (
                  <div key={x.id}>
                    Count sheet from {x.mine ? "you" : x.by}: {DOC[x.state] ?? x.state}
                    <ScanNote scan={x.scan} />
                    {can.includes("evidence.verify") ? <> <a href={`/api/core/evidence?file=${x.id}`} target="_blank" rel="noreferrer">open</a></> : null}
                    {can.includes("evidence.accept") && !x.mine && ["SUBMITTED", "VALIDATED", "INDEPENDENTLY_VERIFIED"].includes(x.state) ? (
                      <button style={button} type="button" disabled={sending} onClick={() => void run(() => put({ id: x.id, decision: "accept" }), "Count sheet accepted.")}>Check and accept this count sheet</button>
                    ) : null}
                  </div>
                ))}
                {can.includes("evidence.submit") ? (
                  <label style={{ display: "block", margin: "8px 0" }}>Upload the count sheet or photo (PDF, JPG or PNG, under 2.5 MB)
                    <input style={field} type="file" accept="application/pdf,image/jpeg,image/png" disabled={sending} onChange={(event) => { uploadCount(d.id, event.target.files?.[0]); event.target.value = ""; }} />
                  </label>
                ) : null}
                {can.includes("quantity.verify") && accepted ? (
                  <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "count", delivery: d.id, qty }), "Count recorded."); }}>
                    <input style={field} placeholder="Units you counted" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                    <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the verified count"}</button>
                  </form>
                ) : null}
              </div>
            ) : null}

            {d?.state === "VERIFIED" && can.includes("goods.receive") ? (
              <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "receive", delivery: d.id, qty, reason: why }), "Received into the store."); }}>
                <input style={field} placeholder="Units you counted into the store" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                <input style={field} placeholder="If different from the verified count, write why" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Receive into the store"}</button>
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
