"use client";
import { LABELS, type Label } from "@/lib/classify";
import { useEffect, useState } from "react";

type Flag = { supplier: string; supplierName: string; flag: string; label: Label; title: string; detail: string; explained?: { reason: string; until: string; id: string } };
const EXPLAINABLE = ["repeated_invoice_amount", "shared_bank_account"];

export default function Panel() {
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<string>("");
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(90);
  const [reload, setReload] = useState(0);
  async function send(body: Record<string, unknown>) {
    try {
      const response = await fetch("/api/core/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not work."); return; }
      setNotice(""); setOpen(""); setReason(""); setReload((n) => n + 1);
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    }
  }
  useEffect(() => {
    (async () => {
      try {
        const response = await fetch("/api/core/watch", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) { setNotice(data.error ?? "That did not open."); setFlags([]); return; }
        setFlags(data.flags);
      } catch {
        setNotice("The signal is slow. Try again.");
        setFlags([]);
      }
    })();
  }, [reload]);
  if (flags === null) return <p>Loading...</p>;
  const names = [...new Set(flags.map((f) => f.supplierName))];
  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      {!notice && flags.length === 0 ? <p>Nothing to look at right now.</p> : null}
      {names.map((name) => (
        <div key={name} style={{ border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" }}>
          <b>{name}</b>
          {flags.filter((f) => f.supplierName === name).map((f, i) => (
            <div key={i} style={{ marginTop: 8 }}>
              <span title={`${LABELS[f.label].means} It does not mean: ${LABELS[f.label].notMeans}`} style={{ border: "1px solid currentColor", borderRadius: 4, padding: "0 6px", fontSize: 12, marginRight: 6 }}>{LABELS[f.label].name}</span>
              <b>{f.title}.</b> {f.detail}.
              {f.explained ? (
                <div role="note"><b>Explained</b> until {f.explained.until}: {f.explained.reason} <button type="button" onClick={() => send({ action: "withdraw", id: f.explained!.id })}>Withdraw</button></div>
              ) : EXPLAINABLE.includes(f.flag) ? (
                open === `${f.supplier}|${f.flag}|${f.detail}` ? (
                  <div>
                    <label>Why is this normal? <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: monthly office rent, lease on file" /></label>
                    <label>For how many days? <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
                    <button type="button" onClick={() => send({ action: "explain", supplier: f.supplier, flag: f.flag, detail: f.detail, reason, days })}>Save the explanation</button>{" "}
                    <button type="button" onClick={() => setOpen("")}>Cancel</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setOpen(`${f.supplier}|${f.flag}|${f.detail}`)}>Explain this</button>
                )
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
