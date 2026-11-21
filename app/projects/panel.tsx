"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Project = { id: string; code: string; name: string; budgetMinor: number; spentMinor: number; manager: string; state: string; proposer: string; mineProposed: boolean; iAmManager: boolean; reason: string | null; change: { id: string; to: number; reason: string; mine: boolean } | null };
type Payment = { id: string; amountMinor: number; supplier: string; state: string; by: string; mine: boolean };
type Run = { id: string; month: string; leftMinor: number; mine: boolean };
type Person = { id: string; name: string; role: string };
type StockCharge = { issue: string; project: string; item: string; quantity: number; unitCostMinor: number | null; mine: boolean };
type Flag = { kind: string; project: string | null; detail: string };

const STATE: Record<string, string> = { PROPOSED: "Waiting for budget approval", ACTIVE: "Active", REJECTED: "Rejected", CLOSED: "Closed" };
const KIND: Record<string, string> = { near_budget: "Near the budget", idle: "No cost for a long time", unclaimed: "Paid but charged to no project" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

export default function Panel() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [stock, setStock] = useState<StockCharge[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [budget, setBudget] = useState("");
  const [manager, setManager] = useState("");
  const [why, setWhy] = useState("");
  const [pick, setPick] = useState("");
  const [amount, setAmount] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/projects", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setProjects([]);
        return;
      }
      setProjects(data.projects); setPayments(data.payments); setRuns(data.runs); setPeople(data.people); setFlags(data.flags); setStock(data.stock ?? []); setCan(data.permissions);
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
      const response = await fetch("/api/core/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setCode(""); setName(""); setBudget(""); setManager(""); setWhy(""); setPick(""); setAmount(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("project.watch") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>What deserves a second look</h2>
          {flags.length === 0 ? <p>Nothing right now.</p> : flags.map((f, i) => (
            <div key={i} style={card}><b>{KIND[f.kind] ?? f.kind}</b><div>{f.project ? `${f.project}: ` : ""}{f.detail}.</div></div>
          ))}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Projects</h2>
      {projects === null ? <p>Loading...</p> : projects.length === 0 ? <p>None yet.</p> : projects.map((p) => (
        <div key={p.id} style={card}>
          <b>{p.code}: {p.name}</b>
          <div>{STATE[p.state] ?? p.state}. Manager {p.iAmManager ? "you" : p.manager}. Proposed by {p.mineProposed ? "you" : p.proposer}.</div>
          <div>Budget {naira(p.budgetMinor)}. Spent {naira(p.spentMinor)}. Left {naira(p.budgetMinor - p.spentMinor)}.</div>
          {p.reason ? <div>Decision: {p.reason}</div> : null}

          {p.state === "PROPOSED" && can.includes("project.decide") && !p.mineProposed && !p.iAmManager ? (
            open === "dec:" + p.id ? (
              <div>
                <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "decide", id: p.id, decision: "approve", reason: why }, "Budget approved. The project is active.")}>Approve the budget</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "decide", id: p.id, decision: "reject", reason: why }, "Rejected.")}>Reject</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("dec:" + p.id)}>Decide the budget</button>
          ) : null}

          {p.change ? (
            <div>
              Budget change waiting: {naira(p.change.to)}. {p.change.reason}
              {can.includes("project.decide") && !p.change.mine && !p.iAmManager ? (
                open === "cd:" + p.id ? (
                  <div>
                    <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                    <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "changedecide", id: p.change!.id, decision: "approve", reason: why }, "Budget changed.")}>Approve</button>
                    <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "changedecide", id: p.change!.id, decision: "reject", reason: why }, "Rejected.")}>Reject</button>
                  </div>
                ) : <button style={button} type="button" onClick={() => setOpen("cd:" + p.id)}>Decide the budget change</button>
              ) : null}
            </div>
          ) : null}

          {p.state === "ACTIVE" && !p.change && can.includes("project.propose") ? (
            open === "chg:" + p.id ? (
              <form onSubmit={(event) => { event.preventDefault(); void run({ action: "change", project: p.id, naira: budget, reason: why }, "Asked. Someone independent must decide."); }}>
                <input style={field} placeholder="New budget in naira" inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} />
                <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Ask for a budget change"}</button>
              </form>
            ) : <button style={button} type="button" onClick={() => setOpen("chg:" + p.id)}>Ask for a budget change</button>
          ) : null}

          {p.state === "ACTIVE" && can.includes("project.charge") ? (
            <div>
              {payments.length > 0 ? (
                open === "pay:" + p.id ? (
                  <div>
                    <select style={field} value={pick || payments[0].id} onChange={(event) => setPick(event.target.value)}>
                      {payments.map((y) => <option key={y.id} value={y.id}>{naira(y.amountMinor)} to {y.supplier}{y.mine ? " (you asked for it)" : ""}</option>)}
                    </select>
                    <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "payment", project: p.id, payment: pick || payments[0].id }, "Charged to the project.")}>Charge this payment to the project</button>
                  </div>
                ) : <button style={button} type="button" onClick={() => setOpen("pay:" + p.id)}>Charge a confirmed payment</button>
              ) : null}
              {stock.filter((z) => z.project === p.id).map((z) => (
                <div key={z.issue} style={{ marginTop: 8 }}>
                  <div>{z.quantity} of {z.item} handed out for this project{z.unitCostMinor === null ? ". No cost yet, so it cannot be charged." : `, about ${naira(z.unitCostMinor * z.quantity)} at the average cost.`}{z.mine ? " (you asked for it or handed it out)" : ""}</div>
                  {z.unitCostMinor !== null && !z.mine ? <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "stock", project: p.id, issue: z.issue }, "Stock charged to the project.")}>Charge this stock to the project</button> : null}
                </div>
              ))}
              {runs.length > 0 ? (
                open === "prl:" + p.id ? (
                  <div>
                    <select style={field} value={pick || runs[0].id} onChange={(event) => setPick(event.target.value)}>
                      {runs.map((r) => <option key={r.id} value={r.id}>{r.month}: {naira(r.leftMinor)} left{r.mine ? " (you prepared it)" : ""}</option>)}
                    </select>
                    <input style={field} placeholder="Share for this project, in naira" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                    <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "payroll", project: p.id, run: pick || runs[0].id, naira: amount }, "Payroll share charged.")}>Charge this payroll share</button>
                  </div>
                ) : <button style={button} type="button" onClick={() => setOpen("prl:" + p.id)}>Charge a payroll share</button>
              ) : null}
            </div>
          ) : null}

          {p.state === "ACTIVE" && can.includes("project.decide") ? (
            open === "cls:" + p.id ? (
              <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "close", project: p.id }, "Project closed.")}>Yes, close this project</button>
            ) : <button style={button} type="button" onClick={() => setOpen("cls:" + p.id)}>Close the project</button>
          ) : null}
        </div>
      ))}

      {can.includes("project.propose") ? (
        open === "new" ? (
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run({ action: "propose", code, name, naira: budget, manager: manager || people[0]?.id }, "Proposed. An owner or director who is neither you nor the manager must approve the budget."); }}>
            <input style={field} placeholder="Project code, for example RD-01" value={code} onChange={(event) => setCode(event.target.value)} maxLength={20} />
            <input style={field} placeholder="Project name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            <input style={field} placeholder="Budget in naira" inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} />
            <label>Project manager
              <select style={field} value={manager || people[0]?.id || ""} onChange={(event) => setManager(event.target.value)}>
                {people.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.role})</option>)}
              </select>
            </label>
            <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Propose the project"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("new")}>Propose a project</button>
      ) : null}
    </div>
  );
}
