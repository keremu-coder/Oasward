"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Waiting = { issue: string; item: string; litres: number; purpose: string; by: string };
type Mine = { id: string; tag: string; description: string; lastReading: number | null };
type Entry = { id: string; tag: string; litres: number; reading: number; by: string; mine: boolean };
type Flag = { kind: string; tag: string | null; litres: number; detail: string };

const KIND: Record<string, string> = { unconfirmed: "Fuel nobody confirmed", heavy_use: "Heavy use" };

export default function Panel() {
  const [waiting, setWaiting] = useState<Waiting[] | null>(null);
  const [mine, setMine] = useState<Mine[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [asset, setAsset] = useState("");
  const [reading, setReading] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/fuel", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setWaiting([]);
        return;
      }
      setWaiting(data.waiting); setMine(data.mine); setEntries(data.entries); setFlags(data.flags); setCan(data.permissions);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function confirm(issue: string) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/fuel", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "confirm", issue, asset: asset || mine[0]?.id, reading }) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice("Confirmed.");
      setReading(""); setAsset(""); setOpen(null);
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

      {can.includes("fuel.watch") ? (
        <div>
          <h2 style={{ fontSize: 18 }}>What deserves a second look</h2>
          {flags.length === 0 ? <p>Nothing right now.</p> : flags.map((f, i) => (
            <div key={i} style={card}>
              <b>{KIND[f.kind] ?? f.kind}</b>
              <div>{f.tag ? `${f.tag}: ` : ""}{f.litres} litres, {f.detail}.</div>
            </div>
          ))}
        </div>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Fuel waiting for confirmation</h2>
      {waiting === null ? <p>Loading...</p> : waiting.length === 0 ? <p>None.</p> : waiting.map((w) => (
        <div key={w.issue} style={card}>
          <b>{w.litres} litres of {w.item}</b>
          <div>For: {w.purpose}. Handed out by {w.by}.</div>
          {mine.length === 0 ? <p>Only the person holding the vehicle or generator can confirm it. You hold none.</p> : open === w.issue ? (
            <form onSubmit={(event) => { event.preventDefault(); void confirm(w.issue); }}>
              <select style={field} value={asset || mine[0].id} onChange={(event) => setAsset(event.target.value)}>
                {mine.map((m) => <option key={m.id} value={m.id}>{m.tag}: {m.description}{m.lastReading !== null ? ` (last reading ${m.lastReading})` : ""}</option>)}
              </select>
              <input style={field} placeholder="Meter reading now (hours or kilometres)" inputMode="decimal" value={reading} onChange={(event) => setReading(event.target.value)} />
              <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "It arrived. Confirm"}</button>
            </form>
          ) : <button style={button} type="button" onClick={() => setOpen(w.issue)}>Confirm it arrived</button>}
        </div>
      ))}

      <h2 style={{ fontSize: 18 }}>Recent confirmations</h2>
      {entries.length === 0 ? <p>None yet.</p> : entries.map((e) => (
        <div key={e.id} style={card}>
          <b>{e.tag}</b>: {e.litres} litres at reading {e.reading}, confirmed by {e.mine ? "you" : e.by}.
        </div>
      ))}
    </div>
  );
}
