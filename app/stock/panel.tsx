"use client";
import ScanNote from "../scan-note";
import { useCallback, useEffect, useRef, useState } from "react";

type Item = { id: string; name: string; unit: string; balance: number; unitCostMinor: number | null };
type ToValue = { delivery: string; item: string; quantity: number; ready: boolean; mine: boolean };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
type Doc = { id: string; state: string; scan?: string; by: string; mine: boolean };
type Issue = { id: string; item: string; quantity: number; purpose: string; state: string; by: string; mine: boolean; approvedByMe: boolean; project: string | null };
type ActiveProject = { id: string; code: string; name: string };
type Count = { id: string; item: string; itemId: string; counted: number; system: number; state: string; by: string; mine: boolean; reason: string | null; evidenceByMe: boolean };
type Receivable = { delivery: string; description: string; quantity: number };

const ISSUE: Record<string, string> = { REQUESTED: "Waiting for approval", APPROVED: "Approved, waiting to be handed out", REJECTED: "Rejected", ISSUED: "Handed out" };
const COUNT: Record<string, string> = { MATCHED: "Matched the record", COUNTED: "Different from the record, waiting for a decision", ADJUSTED: "Record corrected", REJECTED: "Adjustment rejected" };
const DOC: Record<string, string> = { SUBMITTED: "waiting to be checked", VALIDATED: "being checked", INDEPENDENTLY_VERIFIED: "checked", ACCEPTED: "accepted", REJECTED: "rejected" };

export default function Panel() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [counts, setCounts] = useState<Count[]>([]);
  const [receivable, setReceivable] = useState<Receivable[]>([]);
  const [docs, setDocs] = useState<Record<string, Doc[]>>({});
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [qty, setQty] = useState("");
  const [purpose, setPurpose] = useState("");
  const [why, setWhy] = useState("");
  const [pick, setPick] = useState("");
  const [projects, setProjects] = useState<ActiveProject[]>([]);
  const [toValue, setToValue] = useState<ToValue[]>([]);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/stock", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setItems([]);
        return;
      }
      setItems(data.items); setIssues(data.issues); setCounts(data.counts); setReceivable(data.receivable); setDocs(data.docs); setProjects(data.projects ?? []); setToValue(data.toValue ?? []); setCan(data.permissions);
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
      setName(""); setUnit(""); setQty(""); setPurpose(""); setWhy(""); setPick(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/stock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const put = (body: Record<string, unknown>) => fetch("/api/core/evidence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  function upload(item: string, file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file); form.set("type", "physical_measurement"); form.set("subjectType", "stock_item"); form.set("subjectRef", item);
    void run(() => fetch("/api/core/evidence", { method: "POST", body: form }), "Count sheet uploaded. A different person must check it.");
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("stock.receive") && receivable.length > 0 ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Received goods not yet on the shelf record</h2>
          {receivable.map((r) => (
            <div key={r.delivery} style={card}>
              <b>{r.description}</b>
              <div>{r.quantity} units received.</div>
              {open === r.delivery ? (
                items && items.length > 0 ? (
                  <div>
                    <select style={field} value={pick || items[0].id} onChange={(event) => setPick(event.target.value)}>
                      {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                    </select>
                    <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "receive", delivery: r.delivery, item: pick || items[0].id }), "Put on the shelf record.")}>Put on the shelf record</button>
                  </div>
                ) : <p>Add the item below first.</p>
              ) : <button style={button} type="button" onClick={() => setOpen(r.delivery)}>Choose the item</button>}
            </div>
          ))}
        </div>
      ) : null}

      {toValue.length > 0 && can.includes("stock.value") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Goods waiting for a cost</h2>
          {toValue.map((v) => (
            <div key={v.delivery} style={card}>
              <b>{v.quantity} of {v.item}</b>
              <div>{v.ready ? "Its invoice has matched, so it can be valued." : "Waiting for its invoice to match."}</div>
              {v.ready && !v.mine ? <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "value", delivery: v.delivery }), "Cost recorded.")}>Put the invoice cost on these goods</button> : null}
              {v.ready && v.mine ? <div>You put these on the shelf record, so someone else must value them.</div> : null}
            </div>
          ))}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Items</h2>
      {items === null ? <p>Loading...</p> : items.length === 0 ? <p>None yet.</p> : items.map((i) => {
        const list = docs[i.id] ?? [];
        const accepted = list.some((x) => x.state === "ACCEPTED" && !x.mine);
        return (
          <div key={i.id} style={card}>
            <b>{i.name}</b>
            <div>{i.balance} {i.unit} in stock{i.unitCostMinor === null ? ". No cost yet." : `, average cost ${naira(i.unitCostMinor)} each.`}</div>

            {can.includes("stock.request") ? (
              open === "req:" + i.id ? (
                <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "request", item: i.id, qty, purpose }), "Requested. A different person must approve it."); }}>
                  <input style={field} placeholder="How many" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                  <input style={field} placeholder="What it is for" value={purpose} onChange={(event) => setPurpose(event.target.value)} maxLength={200} />
                  <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Ask for it"}</button>
                </form>
              ) : <button style={button} type="button" onClick={() => setOpen("req:" + i.id)}>Ask for some</button>
            ) : null}

            {can.includes("stock.count") || can.includes("evidence.submit") ? (
              <div>
                {list.map((x) => (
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
                  <label style={{ display: "block", margin: "8px 0" }}>Upload a count sheet or photo of the shelf (PDF, JPG or PNG, under 2.5 MB)
                    <input style={field} type="file" accept="application/pdf,image/jpeg,image/png" disabled={sending} onChange={(event) => { upload(i.id, event.target.files?.[0]); event.target.value = ""; }} />
                  </label>
                ) : null}
                {can.includes("stock.count") && accepted ? (
                  open === "cnt:" + i.id ? (
                    <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "count", item: i.id, qty }), "Count recorded."); }}>
                      <input style={field} placeholder="Units you counted" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
                      <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the count"}</button>
                    </form>
                  ) : <button style={button} type="button" onClick={() => setOpen("cnt:" + i.id)}>Record a count</button>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}

      {can.includes("stock.item") ? (
        open === "new" ? (
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "item", name, unit }), "Item added."); }}>
            <input style={field} placeholder="Item name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            <input style={field} placeholder="Unit (pieces, litres, bags)" value={unit} onChange={(event) => setUnit(event.target.value)} maxLength={20} />
            <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Add the item"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("new")}>Add an item</button>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Requests to take stock out</h2>
      {issues.length === 0 ? <p>None yet.</p> : issues.map((s) => (
        <div key={s.id} style={card}>
          <b>{s.quantity} of {s.item}</b>
          <div>For: {s.purpose}. Asked by {s.mine ? "you" : s.by}.</div>
          {s.project ? <div>Project: {s.project}</div> : null}
          {s.state === "REQUESTED" && s.mine && !s.project && projects.length > 0 && can.includes("stock.request") ? (
            open === "prj:" + s.id ? (
              <div>
                <select style={field} value={pick || projects[0].id} onChange={(event) => setPick(event.target.value)}>
                  {projects.map((q) => <option key={q.id} value={q.id}>{q.code}: {q.name}</option>)}
                </select>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "project", id: s.id, project: pick || projects[0].id }), "Project named. It cannot be changed.")}>Name this project</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("prj:" + s.id)}>Name the project it is for</button>
          ) : null}
          <div>{ISSUE[s.state] ?? s.state}</div>
          {s.state === "REQUESTED" && can.includes("stock.approve") && !s.mine ? (
            open === "dec:" + s.id ? (
              <div>
                <input style={field} placeholder="Why (at least 5 characters)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: s.id, decision: "approve", reason: why }), "Approved.")}>Approve</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: s.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("dec:" + s.id)}>Decide</button>
          ) : null}
          {s.state === "APPROVED" && can.includes("stock.issue") && !s.mine && !s.approvedByMe ? (
            <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "issue", id: s.id }), "Handed out and recorded.")}>Hand it out</button>
          ) : null}
        </div>
      ))}

      <h2 style={{ fontSize: 18 }}>Counts</h2>
      {counts.length === 0 ? <p>None yet.</p> : counts.map((c) => (
        <div key={c.id} style={card}>
          <b>{c.item}</b>
          <div>Counted {c.counted}, record said {c.system}, by {c.mine ? "you" : c.by}.</div>
          <div>{COUNT[c.state] ?? c.state}{c.reason ? `: ${c.reason}` : ""}</div>
          {c.state === "COUNTED" && can.includes("stock.adjust") && !c.mine && !c.evidenceByMe ? (
            open === "adj:" + c.id ? (
              <div>
                <input style={field} placeholder="Why (at least 10 characters)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "adjust", id: c.id, decision: "approve", reason: why }), "Record corrected.")}>Correct the record</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "adjust", id: c.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("adj:" + c.id)}>Decide</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
