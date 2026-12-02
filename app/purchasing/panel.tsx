"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Budget = { id: string; name: string; amountMinor: number; committedMinor: number; currency: string; from: string; to: string };
type Quote = { supplier: string; amountMinor: number; validUntil: string; evidence: string };
type Req = { id: string; description: string; amountMinor: number; currency: string; state: string; by: string; mine: boolean; budget: string; reason: string | null; quotes: Quote[] };
type Option = { id: string; name: string };

const STATE: Record<string, string> = { SUBMITTED: "Waiting for approval", APPROVED: "Approved. Collect quotations", REJECTED: "Rejected", ORDERED: "Ordered" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

export default function Panel() {
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [requests, setRequests] = useState<Req[]>([]);
  const [suppliers, setSuppliers] = useState<Option[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [bName, setBName] = useState("");
  const [bAmount, setBAmount] = useState("");
  const [bFrom, setBFrom] = useState(new Date().toISOString().slice(0, 10));
  const [bTo, setBTo] = useState("");
  const [rText, setRText] = useState("");
  const [rAmount, setRAmount] = useState("");
  const [rBudget, setRBudget] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [qSupplier, setQSupplier] = useState("");
  const [qAmount, setQAmount] = useState("");
  const [qUntil, setQUntil] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/purchasing", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setBudgets([]);
        return;
      }
      setBudgets(data.budgets);
      setRequests(data.requests);
      setSuppliers(data.suppliers);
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
      setBName(""); setBAmount(""); setBTo(""); setRText(""); setRAmount(""); setWhy(""); setQAmount(""); setQUntil(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/purchasing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      <h2 style={{ fontSize: 18 }}>Budgets</h2>
      {budgets === null ? <p>Loading...</p> : budgets.length === 0 ? <p>None yet.</p> : budgets.map((b) => (
        <div key={b.id} style={card}><b>{b.name}</b><div>{naira(b.amountMinor)} for {b.from} to {b.to}</div><div>Committed {naira(b.committedMinor)}. Left {naira(b.amountMinor - b.committedMinor)}.</div></div>
      ))}
      {can.includes("budget.manage") ? (
        <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "budget", name: bName, naira: bAmount, from: bFrom, to: bTo }), "Budget added."); }}>
          <h3 style={{ fontSize: 16 }}>Add a budget</h3>
          <input style={field} placeholder="Name, for example Operations Q4" value={bName} onChange={(event) => setBName(event.target.value)} maxLength={80} />
          <input style={field} placeholder="Amount in naira" inputMode="decimal" value={bAmount} onChange={(event) => setBAmount(event.target.value)} />
          <label>From<input style={field} type="date" value={bFrom} onChange={(event) => setBFrom(event.target.value)} /></label>
          <label>To<input style={field} type="date" value={bTo} onChange={(event) => setBTo(event.target.value)} /></label>
          <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Add budget"}</button>
        </form>
      ) : null}

      {can.includes("requisition.create") && budgets && budgets.length > 0 ? (
        <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "request", description: rText, naira: rAmount, budget: rBudget || budgets[0].id }), "Request sent. A different person must approve it."); }}>
          <h2 style={{ fontSize: 18 }}>Ask to buy something</h2>
          <input style={field} placeholder="What is needed" value={rText} onChange={(event) => setRText(event.target.value)} maxLength={200} />
          <input style={field} placeholder="Estimated amount in naira" inputMode="decimal" value={rAmount} onChange={(event) => setRAmount(event.target.value)} />
          <select aria-label="Budget" style={field} value={rBudget || budgets[0].id} onChange={(event) => setRBudget(event.target.value)}>{budgets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Send request"}</button>
        </form>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Requests</h2>
      {requests.length === 0 ? <p>None yet.</p> : requests.map((r) => (
        <div key={r.id} style={card}>
          <div><b>{r.description}</b></div>
          <div>{naira(r.amountMinor)} from {r.budget}. Asked by {r.mine ? "you" : r.by}.</div>
          <div>{STATE[r.state] ?? r.state}{r.reason ? `: ${r.reason}` : ""}</div>
          {r.quotes.map((q) => <div key={q.evidence}>Quotation from {q.supplier}: {naira(q.amountMinor)}, valid until {q.validUntil}</div>)}
          {r.state === "SUBMITTED" && can.includes("requisition.approve") && !r.mine ? (
            open === r.id ? (
              <div>
                <input style={field} placeholder="Why (at least 5 characters)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: r.id, decision: "approve", reason: why }), "Approved.")}>Approve</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: r.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen(r.id)}>Decide</button>
          ) : null}
          {r.state === "APPROVED" && can.includes("quote.record") ? (
            open === r.id ? (
              <form onSubmit={(event) => {
                event.preventDefault();
                const file = (event.currentTarget.elements.namedItem("file") as HTMLInputElement).files?.[0];
                if (!file) { setNotice("Attach the supplier's quotation."); return; }
                const form = new FormData();
                form.set("file", file); form.set("requisition", r.id); form.set("supplier", qSupplier || suppliers[0]?.id || ""); form.set("naira", qAmount); form.set("validUntil", qUntil);
                void run(() => fetch("/api/core/purchasing", { method: "POST", body: form }), "Quotation recorded.");
              }}>
                <h3 style={{ fontSize: 16 }}>Record a quotation</h3>
                {suppliers.length === 0 ? <p>No verified supplier yet. Verify one on the Suppliers screen.</p> : (
                  <select aria-label="Supplier" style={field} value={qSupplier || suppliers[0].id} onChange={(event) => setQSupplier(event.target.value)}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                )}
                <input style={field} placeholder="Quoted amount in naira" inputMode="decimal" value={qAmount} onChange={(event) => setQAmount(event.target.value)} />
                <label>Valid until<input style={field} type="date" value={qUntil} onChange={(event) => setQUntil(event.target.value)} /></label>
                <label>Supplier's quotation (PDF, JPG or PNG, under 2.5 MB)<input style={field} name="file" type="file" accept="application/pdf,image/jpeg,image/png" /></label>
                <button style={button} type="submit" disabled={sending || suppliers.length === 0}>{sending ? "Working..." : "Record quotation"}</button>
                <button style={button} type="button" onClick={() => setOpen(null)}>Close</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen(r.id)}>Record a quotation</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
