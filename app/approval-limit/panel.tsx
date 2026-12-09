"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatMinor } from "@/lib/currency";

type Limit = { limitMinor: number; pendingMinor: number | null; pendingFrom: string | null; currency: string; history: { kind: string; oldMinor: number; newMinor: number; effectiveAt: string; reason: string; changedAt: string }[] };
const money = (minor: number, currency: string) => `${currency} ${formatMinor(minor, currency)}`;
const KIND: Record<string, string> = { lowered: "Lowered", raise_scheduled: "Raise requested", raise_cancelled: "Raise cancelled" };

export default function Panel() {
  const [limit, setLimit] = useState<Limit | null>(null);
  const [canChange, setCanChange] = useState(false);
  const [notice, setNotice] = useState("");
  const [naira, setNaira] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/policy", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not open."); return; }
      setLimit(data.limit); setCanChange(Boolean(data.canChange));
    } catch { setNotice("The signal is slow. Try again."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/core/policy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ naira, reason }) });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not work. Nothing was changed."); }
      else {
        setNotice(data.kind === "raise_scheduled" ? `Raise requested. It starts ${new Date(data.effectiveAt).toLocaleString("en-NG")}.` : data.kind === "raise_cancelled" ? "The waiting raise is cancelled." : "The lower limit is in force now.");
        setNaira(""); setReason(""); await load();
      }
    } catch { setNotice("The signal is slow. Nothing was changed. Try again."); }
    setBusy(false);
  }
  if (!limit && !notice) return <p>Loading...</p>;
  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      {limit ? (
        <>
          <p style={{ fontSize: 20 }}><b>{money(limit.limitMinor, limit.currency)}</b> is the limit now.</p>
          {limit.pendingMinor !== null && limit.pendingFrom ? <p>Waiting: {money(limit.pendingMinor, limit.currency)} starts {new Date(limit.pendingFrom).toLocaleString("en-NG")}.</p> : null}
          {canChange ? (
            <form onSubmit={(event) => void save(event)}>
              <label style={{ display: "grid", gap: 4, margin: "12px 0" }}>New limit in naira
                <input inputMode="numeric" value={naira} onChange={(event) => setNaira(event.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, margin: "12px 0" }}>Why (at least 10 characters)
                <input value={reason} onChange={(event) => setReason(event.target.value)} />
              </label>
              <button type="submit" disabled={busy}>{busy ? "Saving..." : "Change the limit"}</button>
            </form>
          ) : <p>Only the owner can change it.</p>}
          <h2 style={{ fontSize: 16 }}>Changes so far</h2>
          {limit.history.length === 0 ? <p>None. The standard limit is in use.</p> : limit.history.map((h, i) => (
            <p key={i}>{KIND[h.kind] ?? h.kind}: {money(h.oldMinor, limit.currency)} to {money(h.newMinor, limit.currency)}. {h.reason} ({new Date(h.changedAt).toLocaleDateString("en-NG")})</p>
          ))}
        </>
      ) : null}
    </div>
  );
}
