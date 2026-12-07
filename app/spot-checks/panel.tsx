"use client";
import { useCallback, useEffect, useState } from "react";

type Check = { id: string; drawnOn: string; naira: string; currency: string; supplier: string; paymentState: string; state: string; result: string | null; note: string; canCheck: boolean };
const RESULT: Record<string, string> = { matched: "Matched", could_not_match: "Could not match", explained: "Explained" };

export default function Panel() {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState("3");
  const [open, setOpen] = useState<string | null>(null);
  const [result, setResult] = useState("matched");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/spot-checks", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not open."); setChecks([]); return; }
      setChecks(data.checks); setCan(data.permissions ?? []);
    } catch {
      setNotice("The signal is slow. Try again.");
      setChecks([]);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function send(method: "POST" | "PUT", body: Record<string, unknown>, after: (data: { drawn?: number }) => void) {
    if (busy) return;
    setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/core/spot-checks", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) setNotice(data.error ?? "That did not work. Nothing was changed.");
      else { after(data); await load(); }
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (checks === null) return <p>Loading...</p>;
  return (
    <div>
      {can.includes("spotcheck.draw") ? (
        <div className="card">
          <label htmlFor="count">How many payments to draw (1 to 10)</label>
          <input id="count" inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value)} />
          <button type="button" className="primary" disabled={busy} onClick={() => void send("POST", { count: Number(count) }, (data) => setNotice(data.drawn ? `${data.drawn} payment${data.drawn === 1 ? "" : "s"} drawn.` : "No payment is left to draw from the last 90 days."))}>Draw at random</button>
        </div>
      ) : null}
      {notice ? <p role="status" className="note">{notice}</p> : null}
      <p className="note">Could not match is a reason to ask, not a finding against anyone. Nothing in Oasward holds, blocks or flags a person because of a spot-check.</p>
      {checks.length === 0 ? <p>Nothing drawn yet.</p> : null}
      {checks.map((check) => (
        <div className="card" key={check.id}>
          <b>{check.currency} {check.naira}</b> to {check.supplier} · drawn {check.drawnOn} · {check.state === "done" ? RESULT[check.result ?? ""] ?? "Done" : "Open"}
          {check.state === "done" ? <p style={{ fontSize: 13 }}>{check.note}</p> : null}
          {check.state === "open" && !check.canCheck ? <p style={{ fontSize: 13 }}>You took part in this payment, so someone else must check it.</p> : null}
          {check.state === "open" && check.canCheck ? (
            <div>
              <button type="button" disabled={busy} onClick={() => { setOpen(open === check.id ? null : check.id); setNote(""); setResult("matched"); }}>Record what I found</button>
              {open === check.id ? (
                <div>
                  <label style={{ display: "block", margin: "8px 0" }}>Compare the payment with the invoice, the delivery record and the bank line. What did you find?
                    <select value={result} onChange={(event) => setResult(event.target.value)} style={{ display: "block", width: "100%" }}>
                      <option value="matched">Matched</option>
                      <option value="could_not_match">Could not match</option>
                      <option value="explained">A difference with a documented reason</option>
                    </select>
                  </label>
                  <label style={{ display: "block", margin: "8px 0" }}>What did you compare? (at least 20 characters)
                    <input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} style={{ display: "block", width: "100%" }} />
                  </label>
                  <button type="button" className="primary" disabled={busy || note.trim().length < 20} onClick={() => void send("PUT", { id: check.id, result, note }, () => setOpen(null))}>Save</button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
