"use client";
import ScanNote from "../scan-note";
import { useCallback, useEffect, useRef, useState } from "react";

type Doc = { id: string; state: string; scan?: string; by: string; mine: boolean };
type Worker = { id: string; name: string; trade: string; rateMinor: number; bank: string; last4: string; state: string; proposer: string; mineProposed: boolean; verifiedAt: string | null; docs: Doc[] };
type Sheet = { id: string; project: string; date: string; workers: number; totalMinor: number; state: string; by: string; mine: boolean; reason: string | null };
type Project = { id: string; code: string; name: string };

const STATE: Record<string, string> = { PROPOSED: "Added, not yet met in person", VERIFIED: "Met in person", LEFT: "Left" };
const SHEET: Record<string, string> = { SUBMITTED: "Waiting for approval", APPROVED: "Approved and charged", REJECTED: "Rejected" };
const DOC: Record<string, string> = { SUBMITTED: "waiting to be checked", VALIDATED: "being checked", INDEPENDENTLY_VERIFIED: "checked", ACCEPTED: "accepted", REJECTED: "rejected" };
const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
const today = () => new Date().toISOString().slice(0, 10);
/** Offer a fresh confirmation in the last 15 days of the 90 a confirmation lasts. */
const stale = (day: string | null) => !day || Date.now() - new Date(day).getTime() > 75 * 86400000;

export default function Panel() {
  const [workers, setWorkers] = useState<Worker[] | null>(null);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [trade, setTrade] = useState("");
  const [rate, setRate] = useState("");
  const [bank, setBank] = useState("");
  const [account, setAccount] = useState("");
  const [why, setWhy] = useState("");
  const [project, setProject] = useState("");
  const [date, setDate] = useState(today());
  const [picked, setPicked] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/crews", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setWorkers([]);
        return;
      }
      setWorkers(data.workers); setSheets(data.sheets); setProjects(data.projects); setCan(data.permissions);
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
      setName(""); setTrade(""); setRate(""); setBank(""); setAccount(""); setWhy(""); setOpen(null); setPicked({});
      await load();
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  const post = (body: Record<string, unknown>) => fetch("/api/core/crews", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const put = (body: Record<string, unknown>) => fetch("/api/core/evidence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  function upload(worker: string, file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file); form.set("type", "inspection"); form.set("subjectType", "casual_worker"); form.set("subjectRef", worker);
    void run(() => fetch("/api/core/evidence", { method: "POST", body: form }), "Photo or sheet uploaded. A different person must check it.");
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "10px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;
  const payable = (workers ?? []).filter((w) => w.state === "VERIFIED");
  const chosen = Object.entries(picked).filter(([, d]) => d > 0);
  const total = chosen.reduce((sum, [id, d]) => sum + Math.round((payable.find((w) => w.id === id)?.rateMinor ?? 0) * d), 0);

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      <h2 style={{ fontSize: 18 }}>Crew sheets</h2>
      {can.includes("crew.submit") ? (
        open === "sheet" ? (
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "submit", project: project || projects[0]?.id, date, lines: chosen.map(([worker, days]) => ({ worker, days })) }), "Submitted. An owner, director or finance person who is not you must approve it."); }}>
            <label>Project
              <select style={field} value={project || projects[0]?.id || ""} onChange={(event) => setProject(event.target.value)}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.code}, {p.name}</option>)}
              </select>
            </label>
            <label>Working day
              <input style={field} type="date" value={date} max={today()} onChange={(event) => setDate(event.target.value)} />
            </label>
            {payable.length === 0 ? <p>No worker is confirmed in person yet.</p> : payable.map((w) => (
              <label key={w.id} style={{ display: "block", margin: "6px 0" }}>{w.name}, {w.trade} ({naira(w.rateMinor)} a day)
                <select style={field} value={picked[w.id] ?? 0} onChange={(event) => setPicked({ ...picked, [w.id]: Number(event.target.value) })}>
                  <option value={0}>Not on site</option><option value={1}>Full day</option><option value={0.5}>Half day</option>
                </select>
              </label>
            ))}
            <p>{chosen.length} workers, {naira(total)}.</p>
            <button style={button} type="submit" disabled={sending || chosen.length === 0}>{sending ? "Working..." : "Submit the sheet"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("sheet")}>New crew sheet</button>
      ) : null}
      {sheets.length === 0 ? <p>None yet.</p> : sheets.map((s) => (
        <div key={s.id} style={card}>
          <b>{s.project}, {s.date}: {naira(s.totalMinor)}</b>
          <div>{s.workers} workers. Submitted by {s.mine ? "you" : s.by}. {SHEET[s.state] ?? s.state}.</div>
          {s.reason ? <div>Reason: {s.reason}</div> : null}
          {s.state === "SUBMITTED" && can.includes("crew.approve") && !s.mine ? (
            open === "dec:" + s.id ? (
              <div>
                <input style={field} placeholder="Why (10 characters or more)" value={why} onChange={(event) => setWhy(event.target.value)} maxLength={300} />
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: s.id, decision: "approve", reason: why }), "Approved and charged to the project.")}>Approve</button>
                <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "decide", id: s.id, decision: "reject", reason: why }), "Rejected.")}>Reject</button>
              </div>
            ) : <button style={button} type="button" onClick={() => setOpen("dec:" + s.id)}>Decide</button>
          ) : null}
        </div>
      ))}

      <h2 style={{ fontSize: 18 }}>Casual workers</h2>
      {workers === null ? <p>Loading...</p> : workers.length === 0 ? <p>None yet.</p> : workers.map((w) => {
        const accepted = w.docs.some((x) => x.state === "ACCEPTED" && !x.mine);
        const live = w.state !== "LEFT";
        return (
          <div key={w.id} style={card}>
            <b>{w.name}, {w.trade}</b>
            <div>{naira(w.rateMinor)} a day. {w.bank}, account ending {w.last4}.</div>
            <div>{STATE[w.state] ?? w.state}{w.verifiedAt ? `, on ${w.verifiedAt}` : ""}. Added by {w.mineProposed ? "you" : w.proposer}.</div>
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
                {can.includes("worker.verify") && !w.mineProposed && accepted && (w.state === "PROPOSED" || stale(w.verifiedAt)) ? (
                  <button style={button} type="button" disabled={sending} onClick={() => void run(() => post({ action: "verify", worker: w.id }), "Confirmed in person. This worker can be on crew sheets for 90 days.")}>{w.state === "VERIFIED" ? "Confirm again, I met this worker" : "I met this worker in person"}</button>
                ) : null}
              </div>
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
          <form style={card} onSubmit={(event) => { event.preventDefault(); void run(() => post({ action: "propose", name, trade, naira: rate, bank, account }), "Added. A different person must meet them in person before they are on a sheet."); }}>
            <input style={field} placeholder="Full name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            <input style={field} placeholder="Trade (welder, rigger...)" value={trade} onChange={(event) => setTrade(event.target.value)} maxLength={60} />
            <input style={field} placeholder="Daily rate, in naira" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} />
            <input style={field} placeholder="Bank" value={bank} onChange={(event) => setBank(event.target.value)} maxLength={40} />
            <input style={field} placeholder="Account number (10 digits)" inputMode="numeric" value={account} onChange={(event) => setAccount(event.target.value)} maxLength={14} />
            <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Add the worker"}</button>
          </form>
        ) : <button style={button} type="button" onClick={() => setOpen("new")}>Add a casual worker</button>
      ) : null}
    </div>
  );
}
