"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Phase = { id: string; code: string; name: string; budgetMinor: number; spentMinor: number; state: string; proposer: string; mine: boolean; reason: string | null };
type Cost = { id: string; source: string; amountMinor: number; at: string; mine: boolean; phase: string | null };
type Project = { id: string; code: string; name: string; budgetMinor: number; spentMinor: number; manager: string; iAmManager: boolean; state: string; phases: Phase[]; costs: Cost[] };

const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
const SOURCE: Record<string, string> = { payment: "Supplier payment", payroll: "Payroll", stock: "Stock handed out" };
const STATE: Record<string, string> = { PROPOSED: "waiting for approval", APPROVED: "approved", REJECTED: "rejected" };

export default function Panel() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [why, setWhy] = useState("");
  const [pick, setPick] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/phases", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setProjects([]);
        return;
      }
      setProjects(data.projects); setCan(data.permissions);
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
      const response = await fetch("/api/core/phases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setOpen(null); setCode(""); setName(""); setAmount(""); setWhy(""); setPick("");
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
  const when = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short" });

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      {projects === null ? <p>Loading...</p> : projects.length === 0 ? <p>No active project to show. A project manager sees the projects he manages here.</p> : projects.map((p) => {
        const given = p.phases.filter((f) => f.state !== "REJECTED").reduce((s, f) => s + f.budgetMinor, 0);
        const approved = p.phases.filter((f) => f.state === "APPROVED");
        const untagged = p.costs.filter((c) => c.phase === null);
        return (
          <div key={p.id} style={card}>
            <h2 style={{ fontSize: 18, margin: "0 0 6px" }}>{p.code}: {p.name}</h2>
            <div>Budget {naira(p.budgetMinor)}, spent {naira(p.spentMinor)}. Manager: {p.iAmManager ? "you" : p.manager}.</div>
            <div>Given to phases: {naira(given)}. Not yet given: {naira(p.budgetMinor - given)}.</div>

            {p.phases.map((f) => (
              <div key={f.id} style={card}>
                <b>{f.code}: {f.name}</b>, {STATE[f.state] ?? f.state}
                <div>Budget {naira(f.budgetMinor)}, tagged costs {naira(f.spentMinor)}, left {naira(f.budgetMinor - f.spentMinor)}.</div>
                <div><small>Proposed by {f.mine ? "you" : f.proposer}.{f.reason ? ` Reason: ${f.reason}` : ""}</small></div>
                {f.state === "PROPOSED" && can.includes("project.decide") && !f.mine && !p.iAmManager ? (
                  open === "dec:" + f.id ? (
                    <form onSubmit={(event) => { event.preventDefault(); void run({ action: "decide", id: f.id, decision: "approve", reason: why }, "Phase approved."); }}>
                      <input style={field} placeholder="Why (at least 10 characters)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                      <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Approve this phase"}</button>
                      <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "decide", id: f.id, decision: "reject", reason: why }, "Phase rejected.")}>Reject this phase</button>
                    </form>
                  ) : <button style={button} type="button" onClick={() => setOpen("dec:" + f.id)}>Decide on this phase</button>
                ) : null}
              </div>
            ))}

            {can.includes("project.propose") || p.iAmManager ? (
              open === "new:" + p.id ? (
                <form onSubmit={(event) => { event.preventDefault(); void run({ action: "propose", project: p.id, code, name, naira: amount }, "Phase proposed. An owner or director must approve it."); }}>
                  <input style={field} placeholder="Phase code, for example FAB" value={code} onChange={(event) => setCode(event.target.value)} maxLength={20} />
                  <input style={field} placeholder="Phase name, for example Fabrication" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
                  <input style={field} placeholder="Phase budget in naira" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                  <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Propose the phase"}</button>
                </form>
              ) : <button style={button} type="button" onClick={() => setOpen("new:" + p.id)}>Add a phase</button>
            ) : null}

            {untagged.length > 0 && approved.length > 0 && (can.includes("project.charge") || p.iAmManager) ? (
              <div>
                <h3 style={{ fontSize: 16 }}>Costs with no phase yet</h3>
                {untagged.slice(0, 20).map((c) => (
                  <div key={c.id} style={card}>
                    {SOURCE[c.source] ?? c.source}, {naira(c.amountMinor)}, {when(c.at)}
                    {c.mine ? <div><small>You charged this, so someone else must choose its phase.</small></div> : open === "tag:" + c.id ? (
                      <form onSubmit={(event) => { event.preventDefault(); void run({ action: "tag", cost: c.id, phase: pick }, "Cost tagged to the phase."); }}>
                        <select style={field} value={pick} onChange={(event) => setPick(event.target.value)}>
                          <option value="">Choose the phase</option>
                          {approved.map((f) => <option key={f.id} value={f.id}>{f.code}: {f.name}, {naira(f.budgetMinor - f.spentMinor)} left</option>)}
                        </select>
                        <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Tag it"}</button>
                      </form>
                    ) : <button style={button} type="button" onClick={() => setOpen("tag:" + c.id)}>Choose a phase</button>}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
