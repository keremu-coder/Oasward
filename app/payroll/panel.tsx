"use client";
import ScanNote from "../scan-note";
import { useCallback, useEffect, useRef, useState } from "react";

type Doc = { id: string; state: string; scan?: string; by: string; mine: boolean };
type Worker = { id: string; name: string; title: string; payMinor: number; bank: string; last4: string; state: string; proposer: string; mineProposed: boolean; verifiedAt: string | null; pendingChange: { id: string; to: number; reason: string; mine: boolean } | null; docs: Doc[] };
type Run = { id: string; month: string; totalMinor: number; lines: number; leftOut: number; previousMinor: number | null; state: string; by: string; mine: boolean; reason: string | null };
type Flag = { kind: string; name: string; detail: string };

const STATE: Record<string, string> = { PROPOSED: "Added, not yet met in person", VERIFIED: "Met in person", LEFT: "Left" };
const RUN: Record<string, string> = { PREPARED: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected" };
const KIND: Record<string, string> = { expiring: "Confirmation expiring", expired: "Not being paid: confirmation expired", waiting: "Waiting too long", high_pay: "Pay far above the usual" };
const DOC: Record<string, string> = { SUBMITTED: "waiting to be checked", VALIDATED: "being checked", INDEPENDENTLY_VERIFIED: "checked", ACCEPTED: "accepted", REJECTED: "rejected" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

export default function Panel() {
  const [workers, setWorkers] = useState<Worker[] | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [pay, setPay] = useState("");
  const [bank, setBank] = useState("");
  const [account, setAccount] = useState("");
  const [why, setWhy] = useState("");
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/payroll", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setWorkers([]);
        return;
      }
      setWorkers(data.workers); setRuns(data.runs); setFlags(data.flags); setCan(data.permissions);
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
      setName(""); setTitle(""); setPay(""); setBank(""); setAccount(""); setWhy(""); setOpen(null);
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/payroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const put = (body: Record<string, unknown>) => fetch("/api/core/evidence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  function upload(worker: string, file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file); form.set("type", "inspection"); form.set("subjectType", "worker"); form.set("subjectRef", worker);
    void run(() => fetch("/api/core/evidence", { method: "POST", body: form }), "Photo or sheet uploaded. A different person must check it.");
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("payroll.watch") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>What deserves a second look</h2>
          {flags.length === 0 ? <p>Nothing right now.</p> : flags.map((f, i) => (
            <div key={i} style={card}><b>{KIND[f.kind] ?? f.kind}</b><div>{f.name}: {f.detail}.</div></div>
          ))}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Payroll runs</h2>
      {can.includes("payroll.prepare") ? (
        <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "prepare", month }), "Prepared. An owner or director who did not prepare it must decide."); }}>
          <label>Month (like 2026-11)
            <input style={field} value={month} onChange={(event) => setMonth(event.target.value)} maxLength={7} />
          </label>
          <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Prepare this month's payroll"}</button>
        </form>
      ) : null}
      {runs.length === 0 ? <p>None yet.</p> : runs.map((r) => (
        <div key={r.id} style={card}>
          <b>{r.month}: {naira(r.totalMinor)}</b>
          <div>{r.lines} people. Prepared by {r.mine ? "you" : r.by}. {RUN[r.state] ?? r.state}.</div>
          {r.leftOut > 0 ? <div>{r.leftOut} left out because their in-person confirmation is over a year old.</div> : null}
          {r.previousMinor !== null ? <div>Last approved run was {naira(r.previousMinor)}.</div> : null}
          {r.reason ? <div>Reason: {r.reason}</div> : null}
          {r.state === "PREPARED" && can.includes("payroll.decide") && !r.mine ? (
            open === "run:" + r.id ? (
              <div>
                <input style={field} placeholder="Reason (needed to reject, and when the total jumped more than 10 percent)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "rundecide", id: r.id, decision: "approve", reason: why }), "Approved.")}>Approve</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "rundecide", id: r.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("run:" + r.id)}>Decide</button>
          ) : null}
        </div>
      ))}

      <h2 style={{ fontSize: 18 }}>Workers</h2>
      {workers === null ? <p>Loading...</p> : workers.length === 0 ? <p>None yet.</p> : workers.map((w) => {
        const accepted = w.docs.some((x) => x.state === "ACCEPTED" && !x.mine);
        const live = w.state !== "LEFT";
        return (
          <div key={w.id} style={card}>
            <b>{w.name}, {w.title}</b>
            <div>{naira(w.payMinor)} a month. {w.bank}, account ending {w.last4}.</div>
            <div>{STATE[w.state] ?? w.state}{w.verifiedAt ? `, on ${w.verifiedAt}` : ""}. Added by {w.mineProposed ? "you" : w.proposer}.</div>

            {w.pendingChange ? (
              <div>
                Pay change waiting: {naira(w.pendingChange.to)}. {w.pendingChange.reason}
                {can.includes("pay.decide") && !w.pendingChange.mine ? (
                  open === "pc:" + w.id ? (
                    <div>
                      <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                      <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "paydecide", id: w.pendingChange!.id, decision: "approve", reason: why }), "Pay changed.")}>Approve</button>
                      <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "paydecide", id: w.pendingChange!.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
                    </div>
                  ) : <button style={button} type="button" onClick={() => setOpen("pc:" + w.id)}>Decide the pay change</button>
                ) : null}
              </div>
            ) : null}

            {live && (can.includes("worker.verify") || can.includes("evidence.submit")) ? (
              <div>
                {w.docs.map((x) => (
                  <div key={x.id}>
                    Photo or sheet from {x.mine ? "you" : x.by}: {DOC[x.state] ?? x.state}
                    <ScanNote scan={x.scan} />
                    {can.includes("evidence.verify") ? <> <a href={`/api/core/evidence?file=${x.id}`} target="_blank" rel="noreferrer">open</a></> : null}
                    {can.includes("evidence.accept") && !x.mine && ["SUBMITTED", "VALIDATED", "INDEPENDENTLY_VERIFIED"].includes(x.state) ? (
                      <button style={button} type="button" disabled={sending} onClick={() => void run(() => put({ id: x.id, decision: "accept" }), "Accepted.")}>Check and accept this</button>
                    ) : null}
                  </div>
                ))}
                {can.includes("evidence.submit") ? (
                  <label style={{ display: "block", margin: "8px 0" }}>Upload a photo of you with this worker, or a signed sheet (PDF, JPG or PNG, under 2.5 MB)
                    <input style={field} type="file" accept="application/pdf,image/jpeg,image/png" disabled={sending} onChange={(event) => { upload(w.id, event.target.files?.[0]); event.target.value = ""; }} />
                  </label>
                ) : null}
                {can.includes("worker.verify") && !w.mineProposed && accepted ? (
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "verify", worker: w.id }), "Confirmed in person. This worker is now payable for a year.")}>I met this worker in person</button>
                ) : null}
              </div>
            ) : null}

            {live && !w.pendingChange && can.includes("pay.request") ? (
              open === "chg:" + w.id ? (
                <form onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "paychange", worker: w.id, naira: pay, reason: why }), "Asked. An owner or director who is not you must decide."); }}>
                  <input style={field} placeholder="New pay a month, in naira" inputMode="decimal" value={pay} onChange={(event) => setPay(event.target.value)} />
                  <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                  <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Ask for the pay change"}</button>
                </form>
              ) : <button style={button} type="button" onClick={() => setOpen("chg:" + w.id)}>Ask for a pay change</button>
            ) : null}

            {live && can.includes("worker.end") ? (
              open === "end:" + w.id ? (
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "end", worker: w.id }), "Ended. This worker will not be paid.")}>Yes, this worker has left. Stop pay</button>
              ) : <button style={button} type="button" onClick={() => setOpen("end:" + w.id)}>This worker has left</button>
            ) : null}
          </div>
        );
      })}

      {can.includes("worker.propose") ? (
        open === "new" ? (
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "propose", name, title, naira: pay, bank, account }), "Added. A different person must meet them in person before they are paid."); }}>
            <input style={field} placeholder="Full name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            <input style={field} placeholder="Job title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={60} />
            <input style={field} placeholder="Pay a month, in naira" inputMode="decimal" value={pay} onChange={(event) => setPay(event.target.value)} />
            <input style={field} placeholder="Bank" value={bank} onChange={(event) => setBank(event.target.value)} maxLength={40} />
            <input style={field} placeholder="Account number (10 digits)" inputMode="numeric" value={account} onChange={(event) => setAccount(event.target.value)} maxLength={14} />
            <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Add the worker"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("new")}>Add a worker</button>
      ) : null}
    </div>
  );
}
