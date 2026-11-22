"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Rate = { id: string; currency: string; nairaPerUnit: string; source: string; recordedBy: string; recordedAt: string; confirmedBy: string | null; usable: boolean; mine: boolean };

export default function Panel() {
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [can, setCan] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [currency, setCurrency] = useState("USD");
  const [naira, setNaira] = useState("");
  const [source, setSource] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/rates", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setRates([]);
        return;
      }
      setRates(data.rates); setCan(data.permissions);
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
      const response = await fetch("/api/core/rates", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        return;
      }
      setNotice(done);
      setNaira(""); setSource("");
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
  const when = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}

      {can.includes("fx.record") ? (
        <form onSubmit={(event) => { event.preventDefault(); void run({ action: "record", currency, nairaPerUnit: naira, source }, "Rate recorded. Someone else must confirm it."); }}>
          <h2 style={{ fontSize: 18 }}>Record today&apos;s rate</h2>
          <input style={field} placeholder="Currency, for example USD" value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} maxLength={3} />
          <input style={field} placeholder="Naira for one unit, for example 1500" inputMode="decimal" value={naira} onChange={(event) => setNaira(event.target.value)} maxLength={12} />
          <input style={field} placeholder="Where the rate came from" value={source} onChange={(event) => setSource(event.target.value)} maxLength={200} />
          <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Record the rate"}</button>
        </form>
      ) : null}

      <h2 style={{ fontSize: 18 }}>Rates</h2>
      {rates === null ? <p>Loading...</p> : rates.length === 0 ? <p>None yet. Foreign-currency orders cannot be approved until a rate is recorded and confirmed.</p> : rates.map((r) => (
        <div key={r.id} style={card}>
          <b>1 {r.currency} = NGN {Number(r.nairaPerUnit.split(".")[0]).toLocaleString("en-NG")}.{r.nairaPerUnit.split(".")[1]}</b>
          <div>{r.source}</div>
          <div><small>Recorded by {r.mine ? "you" : r.recordedBy}, {when(r.recordedAt)}.</small></div>
          <div>{r.confirmedBy ? (r.usable ? `Confirmed by ${r.confirmedBy}. In use.` : `Confirmed by ${r.confirmedBy}, but older than 14 days. Not in use.`) : "Waiting for a second person to confirm."}</div>
          {!r.confirmedBy && !r.mine && can.includes("fx.confirm") ? (
            <button style={button} type="button" disabled={sending} onClick={() => void run({ action: "confirm", id: r.id }, "Rate confirmed.")}>Confirm this rate</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
