"use client";
import ScanNote from "../scan-note";
import { useCallback, useEffect, useRef, useState } from "react";

type ItemFlag = { id: string; name: string; unit: string; required: boolean };
type Doc = { id: string; state: string; scan?: string; by: string; mine: boolean };
type OnShelf = { delivery: string; itemId: string; item: string; description: string; received: number; covered: number; docs: Doc[] };
type Cert = { id: string; item: string; itemId: string; certNo: string; heatNo: string; mill: string; quantity: number; used: number; deliveryDesc: string };
type Waiting = { id: string; item: string; itemId: string; quantity: number; attached: number; required: boolean; purpose: string; mine: boolean; approvedByMe: boolean; project: string | null };

const DOC: Record<string, string> = { SUBMITTED: "waiting to be checked", VALIDATED: "being checked", INDEPENDENTLY_VERIFIED: "checked", ACCEPTED: "accepted", REJECTED: "rejected" };

export default function Panel() {
  const [items, setItems] = useState<ItemFlag[] | null>(null);
  const [onShelf, setOnShelf] = useState<OnShelf[]>([]);
  const [certs, setCerts] = useState<Cert[]>([]);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [certNo, setCertNo] = useState("");
  const [heatNo, setHeatNo] = useState("");
  const [mill, setMill] = useState("");
  const [qty, setQty] = useState("");
  const [pick, setPick] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/certificates", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setItems([]);
        return;
      }
      setItems(data.items); setOnShelf(data.onShelf); setCerts(data.certs); setWaiting(data.waiting); setCan(data.permissions);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(make: () => Promise<Response>, done: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await make();
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setOpen(null); setQty(""); setCertNo(""); setHeatNo(""); setMill(""); setPick("");
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/certificates", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const put = (body: Record<string, unknown>) => fetch("/api/core/evidence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  function upload(delivery: string, file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file); form.set("type", "external_document"); form.set("subjectType", "delivery"); form.set("subjectRef", delivery);
    void run(() => fetch("/api/core/evidence", { method: "POST", body: form }), "Certificate uploaded. A different person must check it.");
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {waiting.length > 0 ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Approved stock waiting to be handed out</h2>
          {waiting.map((w) => {
            const usable = certs.filter((c) => c.itemId === w.itemId && c.quantity - c.used > 0);
            return (
              <div key={w.id} style={card}>
                <b>{w.quantity} of {w.item}</b>{w.project ? <> for {w.project}</> : null}
                <div>{w.purpose}</div>
                <div>{w.required ? `Certificates attached: ${w.attached} of ${w.quantity}.` : "This item does not need a certificate."}</div>
                {can.includes("stock.issue") && !w.mine && !w.approvedByMe && w.attached < w.quantity ? (
                  open === "att:" + w.id ? (
                    <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "attach", issue: w.id, certificate: pick, quantity: qty }), "Certificate attached."); }}>
                      <select style={field} value={pick} onChange={(event) => setPick(event.target.value)}>
                        <option value="">Choose the certificate</option>
                        {usable.map((c) => <option key={c.id} value={c.id}>{c.certNo}, heat {c.heatNo}, {c.quantity - c.used} left</option>)}
                      </select>
                      <input style={field} placeholder="How many it covers" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                      <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Attach"}</button>
                    </form>
                  ) : <button style={button} type="button" onClick={() => setOpen("att:" + w.id)}>Attach a certificate</button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Certificates on record</h2>
      {certs.length === 0 ? <p>None yet.</p> : certs.map((c) => (
        <div key={c.id} style={card}>
          <b>{c.certNo}</b>, heat {c.heatNo}{c.mill ? <>, {c.mill}</> : null}
          <div>{c.item}: covers {c.quantity}, {c.used} handed out, {c.quantity - c.used} left.</div>
          <div><small>From: {c.deliveryDesc}</small></div>
        </div>
      ))}

      {can.includes("stock.certificate") || can.includes("evidence.submit") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Deliveries that need certificates</h2>
          {onShelf.length === 0 ? <p>None. Mark an item below as needing a certificate.</p> : onShelf.map((d) => (
            <div key={d.delivery} style={card}>
              <b>{d.description}</b>
              <div>{d.item}: {d.received} received, {d.covered} covered by certificates.</div>
              {d.docs.map((x) => (
                <div key={x.id}>
                  Certificate document from {x.mine ? "you" : x.by}: {DOC[x.state] ?? x.state}
                    <ScanNote scan={x.scan} />
                  {can.includes("evidence.verify") ? <> <a href={`/api/core/evidence?file=${x.id}`} target="_blank" rel="noreferrer">open</a></> : null}
                  {can.includes("evidence.accept") && !x.mine && ["SUBMITTED", "VALIDATED", "INDEPENDENTLY_VERIFIED"].includes(x.state) ? (
                    <button style={button} type="button" disabled={sending} onClick={() => void run(() => put({ id: x.id, decision: "accept" }), "Certificate document accepted.")}>Check and accept this document</button>
                  ) : null}
                </div>
              ))}
              {can.includes("evidence.submit") ? (
                <label style={{ display: "block", margin: "8px 0" }}>Upload the mill certificate (PDF, JPG or PNG, under 2.5 MB)
                  <input style={field} type="file" accept="application/pdf,image/jpeg,image/png" disabled={sending} onChange={(event) => { upload(d.delivery, event.target.files?.[0]); event.target.value = ""; }} />
                </label>
              ) : null}
              {can.includes("stock.certificate") && d.covered < d.received ? (
                open === "rec:" + d.delivery ? (
                  <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "record", delivery: d.delivery, certNo, heatNo, mill, quantity: qty }), "Certificate recorded."); }}>
                    <input style={field} placeholder="Certificate number" value={certNo} onChange={(event) => setCertNo(event.target.value)} maxLength={60} />
                    <input style={field} placeholder="Heat or batch number" value={heatNo} onChange={(event) => setHeatNo(event.target.value)} maxLength={60} />
                    <input style={field} placeholder="Mill (optional)" value={mill} onChange={(event) => setMill(event.target.value)} maxLength={80} />
                    <input style={field} placeholder={`How many it covers (up to ${d.received - d.covered})`} inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                    <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the certificate"}</button>
                  </form>
                ) : <button style={button} type="button" onClick={() => setOpen("rec:" + d.delivery)}>Record a certificate</button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Items</h2>
      {items === null ? <p>Loading...</p> : items.length === 0 ? <p>No items yet. Add them on the Stock screen.</p> : items.map((i) => (
        <div key={i.id} style={card}>
          <b>{i.name}</b> ({i.unit}): {i.required ? "certificate required" : "no certificate needed"}
          {can.includes("stock.item") ? (
            <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "require", item: i.id, required: !i.required }), i.required ? "No longer needs a certificate." : "Now needs a certificate.")}>{i.required ? "Stop requiring certificates" : "Require certificates for this item"}</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
