"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatMinor } from "@/lib/currency";
import { canOfferRelease, freezeNotice, type HeldFreezeView } from "./freezenotice";

type Held = { id: string; payment: string; amountMinor: number; currency: string; reason: string; state: string; createdAt: string; supplier: string | null; missingEvidence: string[]; releaseAfter: string | null };

const EVIDENCE_WORDS: Record<string, string> = { independent_confirmation: "an independent confirmation (for example a call-back to the supplier)" };

function newKey() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export default function Panel() {
  const [holds, setHolds] = useState<Held[] | null>(null);
  const [freeze, setFreeze] = useState<HeldFreezeView | null>(null);
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const key = useRef(newKey());

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/holds", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setHolds([]);
        setFreeze({ state: "UNKNOWN", releaseAllowed: false });
        return;
      }
      setHolds(data.holds);
      setFreeze(data.freeze && typeof data.freeze.state === "string" ? data.freeze : { state: "UNKNOWN", releaseAllowed: false });
    } catch {
      setNotice("The signal is slow. Try again.");
      // A failed refresh must not leave an earlier "OFF" on screen: stale state is treated as not known.
      setFreeze({ state: "UNKNOWN", releaseAllowed: false });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function decide(hold: string, decision: "release" | "reject" | "finish" | "cancel") {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/core/holds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hold, decision, reason, key: key.current, code }),
      });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not work. Nothing was changed.");
        if (data.freeze && typeof data.freeze.state === "string") setFreeze(data.freeze);
        return;
      }
      key.current = newKey();
      setCode("");
      setReason("");
      setOpen(null);
      setNotice(
        decision === "reject" ? "Rejected. The payment will not be made."
        : decision === "cancel" ? "The release was cancelled. Nothing was paid."
        : data.state === "RELEASE_PENDING" ? "Release requested. Because the amount is very large, it can be completed after the waiting period, by a different owner if there is one."
        : "Released. The payment can now go to approval.");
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
  const money = (minor: number, currency: string) => `${currency} ${formatMinor(minor, currency)}`;

  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      {(() => { const note = freezeNotice(freeze); return note ? <p role="status" className="oh-note"><strong>{note.title}</strong> {note.text}</p> : null; })()}
      {holds === null ? <p>Loading...</p> : holds.length === 0 ? <p>Nothing is waiting for you.</p> : holds.map((hold) => (
        <div key={hold.id} style={{ border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" }}>
          <div><b>{money(hold.amountMinor, hold.currency)}</b>{hold.supplier ? ` to ${hold.supplier}` : ""}</div>
          <div>{hold.reason}</div>
          {hold.missingEvidence.length > 0 ? <div>Still needed before release: {hold.missingEvidence.map((t) => EVIDENCE_WORDS[t] ?? t).join(", ")}.</div> : null}
          {hold.state === "RELEASE_PENDING" ? <div><b>Release requested. Waiting period until {hold.releaseAfter ? new Date(hold.releaseAfter).toLocaleString("en-NG") : "later"}.</b> If you did not ask for this, cancel it.</div> : null}
          {open === hold.id && hold.state === "RELEASE_PENDING" ? (
            <div>
              <label>Why (10 to 300 characters)
                <textarea style={field} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} />
              </label>
              <label>Your six numbers, typed now
                <input style={field} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} />
              </label>
              <button style={button} type="button" disabled={sending || !canOfferRelease(freeze)} onClick={() => void decide(hold.id, "finish")}>{sending ? "Working..." : "Complete the release"}</button>
              <button style={button} type="button" disabled={sending} onClick={() => void decide(hold.id, "cancel")}>{sending ? "Working..." : "Cancel the release"}</button>
              <button style={button} type="button" disabled={sending} onClick={() => setOpen(null)}>Close</button>
            </div>
          ) : open === hold.id ? (
            <div>
              <label>Why (10 to 300 characters)
                <textarea style={field} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} />
              </label>
              <label>Your six numbers, typed now
                <input style={field} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} />
              </label>
              <button style={button} type="button" disabled={sending || !canOfferRelease(freeze)} onClick={() => void decide(hold.id, "release")}>{sending ? "Working..." : "Release this payment"}</button>
              <button style={button} type="button" disabled={sending} onClick={() => void decide(hold.id, "reject")}>{sending ? "Working..." : "Reject this payment"}</button>
              <button style={button} type="button" disabled={sending} onClick={() => setOpen(null)}>Cancel</button>
            </div>
          ) : <button style={button} type="button" onClick={() => { setOpen(hold.id); setNotice(""); }}>Decide</button>}
        </div>
      ))}
    </div>
  );
}
