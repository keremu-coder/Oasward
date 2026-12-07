"use client";
import { useCallback, useEffect, useState } from "react";

type Tip = { id: string; receivedOn: string; category: string; body: string; state: string; note: string };
const NAMES: Record<string, string> = { payment: "A payment", supplier: "A supplier", payroll: "Wages or workers", stock: "Stock or goods", owner_or_manager: "A manager or the owner", other: "Something else" };
const STATE: Record<string, string> = { new: "New", looked_at: "Looked at", closed: "Closed" };

export default function Panel() {
  const [tips, setTips] = useState<Tip[] | null>(null);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/tips", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not open."); setTips([]); return; }
      setTips(data.tips); setCan(data.permissions ?? []);
    } catch {
      setNotice("The signal is slow. Try again.");
      setTips([]);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function call(method: "POST" | "PUT", body: Record<string, unknown> | undefined, after: (data: { path?: string }) => void) {
    if (busy) return;
    setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/core/tips", { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) setNotice(data.error ?? "That did not work. Nothing was changed.");
      else { after(data); await load(); }
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (tips === null) return <p>Loading...</p>;
  const full = link ? `${window.location.origin}${link}` : "";
  return (
    <div>
      {can.includes("tip.manage") ? (
        <div className="card">
          <b>The tip link</b>
          <p>Making a new link stops the old one. The link is shown once, here. Share it with staff in person or on a group they trust. Anyone holding it can send tips, so do not post it publicly.</p>
          <button type="button" className="primary" disabled={busy} onClick={() => void call("POST", undefined, (data) => setLink(data.path ?? ""))}>Make a new tip link</button>
          {full ? <p style={{ wordBreak: "break-all" }}><b>{full}</b></p> : null}
        </div>
      ) : null}
      {notice ? <p role="alert" className="note">{notice}</p> : null}
      {tips.length === 0 ? <p>No tips yet.</p> : null}
      {tips.map((tip) => (
        <div className="card" key={tip.id}>
          <b>{NAMES[tip.category] ?? tip.category}</b> · {tip.receivedOn} · {STATE[tip.state] ?? tip.state}
          <p style={{ whiteSpace: "pre-wrap" }}>{tip.body}</p>
          {tip.note ? <p style={{ fontSize: 13 }}>Handled: {tip.note}</p> : null}
          {tip.state !== "closed" ? (
            <div>
              {tip.state === "new" ? <button type="button" disabled={busy} onClick={() => void call("PUT", { id: tip.id, state: "looked_at" }, () => undefined)}>Mark as looked at</button> : null}
              <button type="button" disabled={busy} onClick={() => { const note = window.prompt("How was it dealt with? A few words."); if (note) void call("PUT", { id: tip.id, state: "closed", note }, () => undefined); }}>Close it</button>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
