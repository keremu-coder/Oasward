"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Agreement = { id: string; project: string; supplier: string; kind: string; description: string; unit: string; rateMinor: number; agreedUnits: number; ceilingMinor: number; state: string; by: string; mine: boolean; reason: string | null; loggedUnits: number; confirmedUnits: number; claimedUnits: number; certifiedMinor: number };
type Entry = { id: string; agreement: string; date: string; units: number; note: string | null; by: string; mine: boolean };
type Claim = { id: string; agreement: string; units: number; amountMinor: number; invoice: string; by: string; mine: boolean };
type Choice = { id: string; label: string };

const STATE: Record<string, string> = { PROPOSED: "Waiting for approval", ACTIVE: "Active", REJECTED: "Rejected", CLOSED: "Closed" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
const today = () => new Date().toISOString().slice(0, 10);

export default function Panel() {
  const [agreements, setAgreements] = useState<Agreement[] | null>(null);
  const [days, setDays] = useState<Entry[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [projects, setProjects] = useState<Choice[]>([]);
  const [suppliers, setSuppliers] = useState<Choice[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [project, setProject] = useState("");
  const [supplier, setSupplier] = useState("");
  const [kind, setKind] = useState("EQUIPMENT");
  const [what, setWhat] = useState("");
  const [unit, setUnit] = useState("day");
  const [rate, setRate] = useState("");
  const [count, setCount] = useState("");
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");
  const [invoice, setInvoice] = useState("");
  const [why, setWhy] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/hires", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not open."); setAgreements([]); return; }
      setAgreements(data.agreements); setDays(data.waitingDays); setClaims(data.waitingClaims); setProjects(data.projects); setSuppliers(data.suppliers); setCan(data.permissions);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(job: () => Promise<Response>, done: string) {
    if (busy.current) return;
    busy.current = true; setSending(true); setNotice("");
    try {
      const response = await job();
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not work. Nothing was changed."); return; }
      setNotice(done);
      setWhat(""); setRate(""); setCount(""); setNote(""); setInvoice(""); setWhy(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false; setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/hires", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("hire.propose") ? (
        open === "new" ? (
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "propose", project: project || projects[0]?.id, supplier: supplier || suppliers[0]?.id, kind, description: what, unit, naira: rate, units: count }), "Proposed. An owner or director who is not you must approve it."); }}>
            <label>Project
              <select style={field} value={project || projects[0]?.id || ""} onChange={(event) => setProject(event.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            </label>
            <label>Supplier (verified only)
              <select style={field} value={supplier || suppliers[0]?.id || ""} onChange={(event) => setSupplier(event.target.value)}>{suppliers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            </label>
            <label>Kind
              <select style={field} value={kind} onChange={(event) => setKind(event.target.value)}><option value="EQUIPMENT">Equipment</option><option value="SUBCONTRACT">Subcontractor</option></select>
            </label>
            <input style={field} placeholder="What is hired (50 tonne crane)" value={what} onChange={(event) => setWhat(event.target.value)} maxLength={120} />
            <input style={field} placeholder="Unit (day)" value={unit} onChange={(event) => setUnit(event.target.value)} maxLength={20} />
            <input style={field} placeholder="Rate per unit, in naira" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} />
            <input style={field} placeholder="Agreed number of units" inputMode="decimal" value={count} onChange={(event) => setCount(event.target.value)} />
            <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Propose the hire"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("new")}>Propose a hire</button>
      ) : null}

      {days.length > 0 && can.includes("hire.confirm") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Days waiting to be confirmed</h2>
          {days.map((d) => {
            const a = agreements?.find((x) => x.id === d.agreement);
            return (
              <div key={d.id} style={card}>
                <b>{a ? `${a.description}, ${a.supplier}` : "Hire"}: {d.units} on {d.date}</b>
                <div>Logged by {d.mine ? "you" : d.by}.{d.note ? ` ${d.note}` : ""}</div>
                {!d.mine ? (
                  <div>
                    <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "confirm", id: d.id, decision: "confirm" }), "Confirmed.")}>I saw it work this day</button>
                    <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "confirm", id: d.id, decision: "reject" }), "Rejected.")}>This day is wrong</button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {claims.length > 0 && can.includes("hire.certify") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>Claims waiting to be certified</h2>
          {claims.map((c) => {
            const a = agreements?.find((x) => x.id === c.agreement);
            return (
              <div key={c.id} style={card}>
                <b>{a ? `${a.description}, ${a.supplier}` : "Hire"}: {c.units} units, {naira(c.amountMinor)}</b>
                <div>Invoice {c.invoice}. Filed by {c.mine ? "you" : c.by}.</div>
                {!c.mine ? (
                  open === "cert:" + c.id ? (
                    <div>
                      <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                      <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "certify", id: c.id, decision: "approve", reason: why }), "Certified and charged to the project.")}>Certify</button>
                      <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "certify", id: c.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
                    </div>
                  ) : <button style={button} type="button" onClick={() => setOpen("cert:" + c.id)}>Decide</button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Hires</h2>
      {agreements === null ? <p>Loading...</p> : agreements.length === 0 ? <p>None yet.</p> : agreements.map((a) => (
        <div key={a.id} style={card}>
          <b>{a.description}, {a.supplier}</b>
          <div>{a.project}. {a.kind === "EQUIPMENT" ? "Equipment" : "Subcontractor"}. {naira(a.rateMinor)} per {a.unit}, {a.agreedUnits} {a.unit}s agreed, ceiling {naira(a.ceilingMinor)}.</div>
          <div>{STATE[a.state] ?? a.state}. Proposed by {a.mine ? "you" : a.by}.{a.reason ? ` Reason: ${a.reason}` : ""}</div>
          {a.state === "ACTIVE" ? <div>Logged {a.loggedUnits}, confirmed {a.confirmedUnits}, claimed {a.claimedUnits}. Certified so far {naira(a.certifiedMinor)}.</div> : null}

          {a.state === "PROPOSED" && can.includes("hire.decide") && !a.mine ? (
            open === "dec:" + a.id ? (
              <div>
                <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: a.id, decision: "approve", reason: why }), "Approved.")}>Approve</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: a.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("dec:" + a.id)}>Decide</button>
          ) : null}

          {a.state === "ACTIVE" && can.includes("hire.log") ? (
            open === "log:" + a.id ? (
              <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "log", agreement: a.id, date, units: count, note }), "Logged. A different person must confirm it."); }}>
                <input style={field} type="date" value={date} max={today()} onChange={(event) => setDate(event.target.value)} />
                <input style={field} placeholder={`Units worked (a ${a.unit} is at most 1)`} inputMode="decimal" value={count} onChange={(event) => setCount(event.target.value)} />
                <input style={field} placeholder="Note (optional)" value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Log the day"}</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen("log:" + a.id)}>Log a day worked</button>
          ) : null}

          {a.state === "ACTIVE" && can.includes("hire.claim") ? (
            open === "claim:" + a.id ? (
              <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "claim", agreement: a.id, units: count, invoice }), "Claim filed. A different person must certify it."); }}>
                <input style={field} placeholder={`Units claimed (up to ${Math.max(0, a.confirmedUnits - a.claimedUnits)})`} inputMode="decimal" value={count} onChange={(event) => setCount(event.target.value)} />
                <input style={field} placeholder="Supplier's invoice number" value={invoice} onChange={(event) => setInvoice(event.target.value)} maxLength={60} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "File the claim"}</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen("claim:" + a.id)}>File a supplier claim</button>
          ) : null}

          {a.state === "ACTIVE" && can.includes("hire.decide") ? (
            open === "close:" + a.id ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "close", id: a.id }), "Closed.")}>Yes, close this hire</button>
            ) : <button style={button} type="button" onClick={() => setOpen("close:" + a.id)}>Close this hire</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
