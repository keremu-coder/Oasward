"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The one payment-freeze control. Every screen that offers the freeze uses this, so the name, the confirmation, the
 * six-number check and the wording are the same everywhere.
 *
 * Turning the freeze on or off needs the owner's fresh six numbers (POST /api/freeze). The control sends them itself and calls
 * onFreeze only after the server has confirmed that every store holding the freeze was written. On any failure it shows the
 * reason and nothing changes on screen.
 *
 * What the wording may claim depends on what the server says it can enforce (GET /api/freeze `coverage`):
 *  - "database": the company-records freeze (migration 071) exists and answered, so Oasward-managed releases in the bill book and in the
 *    company records are stopped.
 *  - anything else: only the bill-book freeze applies. The words say so and do not claim more.
 */
export const FREEZE_NAME = "Payment freeze";

type Status = { status: "on" | "off" | "mismatch" | "unknown"; frozen: boolean; coverage: "database" | "bill_book_only" | "unknown"; database: string; billBook: boolean };

export function FreezeControl({
  frozen,
  company,
  onFreeze,
  compact = false,
}: {
  frozen: boolean;
  company: string;
  /** Called only after the server confirmed the change. */
  onFreeze: (on: boolean) => void;
  /** Button only, for the Command centre and the old Home. Same dialog, same words. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState("");
  const [st, setSt] = useState<Status | "checking" | "failed">("checking");
  const [tick, setTick] = useState(0);
  const [target, setTarget] = useState(false);
  const cover: "database" | "bill_book_only" | "unknown" | "checking" = st === "checking" ? "checking" : st === "failed" ? "unknown" : st.coverage;
  // What is true right now, from the server. Never "off" unless the server said so: unknown and checking are shown as such.
  const now: "checking" | "on" | "off" | "mismatch" | "unknown" = st === "checking" ? "checking" : st === "failed" ? "unknown" : st.status;
  const first = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); return; }
      if (event.key !== "Tab") return;
      // Keep the keyboard (and a screen reader's virtual cursor) inside the dialog while it is open.
      const box = document.querySelector<HTMLElement>(".oh-dialog");
      const items = box ? Array.from(box.querySelectorAll<HTMLElement>("button:not([disabled]), input, [href]")) : [];
      if (items.length === 0) return;
      const firstItem = items[0]; const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem.focus(); }
      else if (box && !box.contains(document.activeElement)) { event.preventDefault(); firstItem.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); back.current?.focus(); };
  }, [open]);
  useEffect(() => { setBusy(false); setOpen(false); setCode(""); setProblem(""); setTick((n) => n + 1); }, [frozen]);
  useEffect(() => {
    let live = true;
    fetch("/api/freeze", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: Status | null) => {
        if (!live) return;
        setSt(data && ["on", "off", "mismatch", "unknown"].includes(data.status) ? data : "failed");
      })
      .catch(() => { if (live) setSt("failed"); });
    return () => { live = false; };
  }, [frozen, open, tick]);
  const confirm = async () => {
    if (busy) return;
    if (!code.trim()) { setProblem("Type the six numbers from your phone."); return; }
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch("/api/freeze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: target, code }) });
      const data = (await response.json().catch(() => ({}))) as { error?: string; ok?: boolean };
      if (!response.ok || !data.ok) {
        setProblem(data.error ?? "The payment freeze was not changed. Try again.");
        setBusy(false);
        return;
      }
      setCode("");
      setTick((n) => n + 1);
      onFreeze(target);
    } catch {
      setProblem("The signal is slow. The payment freeze was not changed. Try again.");
      setBusy(false);
    }
  };
  const who = company || "this company";

  const ask = (on: boolean) => { setTarget(on); setProblem(""); setCode(""); setOpen(true); };
  const button = now === "unknown" ? (
    <button type="button" ref={back} className="oh-btn" onClick={() => { setSt("checking"); setTick((n) => n + 1); }}>Check the payment freeze again</button>
  ) : now === "checking" ? (
    <button type="button" ref={back} className="oh-btn" disabled aria-busy>Checking the payment freeze…</button>
  ) : now === "mismatch" ? (
    <span className="oh-freeze-pair">
      <button type="button" ref={back} className="oh-btn oh-danger" onClick={() => ask(true)} aria-haspopup="dialog">Freeze everywhere…</button>
      <button type="button" className="oh-btn" onClick={() => ask(false)} aria-haspopup="dialog">Lift everywhere…</button>
    </span>
  ) : (
    <button type="button" ref={back} className={now === "on" ? "oh-btn" : "oh-btn oh-danger"} onClick={() => ask(now !== "on")} aria-haspopup="dialog">
      {now === "on" ? "Lift the payment freeze…" : "Freeze payments…"}
    </button>
  );
  const dialog = open ? (
    <div className="oh-scrim" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div className="oh-dialog" role="alertdialog" aria-modal="true" aria-labelledby="oh-fz-title" aria-describedby="oh-fz-body">
        <h2 id="oh-fz-title">{target ? "Freeze payments?" : "Lift the payment freeze?"}</h2>
        <div id="oh-fz-body">
          {!target ? (
            <ul>
              <li>Only {who}. No other company is affected.</li>
              <li>Oasward-managed payments can be released again. Each one still needs every answer and approval it needed before.</li>
              <li>Only the owner can lift it. No staff member can, whatever their permissions.</li>
              <li>Needs your six numbers now. A sign-in alone is not enough. The change is written to the record.</li>
            </ul>
          ) : (
            <ul>
              <li>Only {who}. No other company is affected.</li>
              {cover === "database" ? (
                <li><b>Stops, in the company records themselves:</b> approving, instructing or sending a payment, releasing a held payment, creating a bank dispatch, and approving payroll or a crew sheet. This holds even if someone uses another route.</li>
              ) : cover === "checking" ? (
                <li>Checking what the freeze can stop here…</li>
              ) : (
                <li><b>Stops only:</b> bill releases in the bill book. <b>Payments in the company records are NOT frozen</b>, because the company-records freeze is not available here right now ({cover === "unknown" ? "it could not be checked" : "it is not installed"}). Review those separately.</li>
              )}
              <li><b>Already sent to the bank:</b> not called back. Oasward cannot recall a payment the bank already has. Anything approved but not yet sent waits until you lift the freeze.</li>
              <li><b>Never stopped:</b> payments made outside Oasward, such as the bank app, a branch, a standing order or cash. The bank itself is not frozen.</li>
              <li><b>Still works:</b> rejecting a payment, collecting evidence, investigations, and recording a bank confirmation.</li>
              <li>Only the owner can freeze it. No staff member can, whatever their permissions. Needs your six numbers now. The change is written to the record.</li>
            </ul>
          )}
          <label className="oh-field">
            <span>Your six numbers</span>
            <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} aria-invalid={problem ? true : undefined} aria-describedby={problem ? "oh-fz-err" : undefined} />
          </label>
          {problem ? <p id="oh-fz-err" role="alert" className="oh-fz-err">{problem}</p> : null}
        </div>
        <div className="oh-dialog-actions">
          <button type="button" ref={first} className="oh-btn" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className={!target ? "oh-btn primary" : "oh-btn oh-danger solid"} onClick={confirm} disabled={busy || cover === "checking"} aria-busy={busy}>
            {busy ? "Working…" : !target ? "Yes, lift the freeze" : "Yes, freeze payments"}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (compact) return <span className="oh-freeze-compact">{button}{dialog}</span>;
  return (
    <div className={`oh-freeze ${frozen ? "on" : ""}`}>
      <div>
        <h2 className="oh-h">{FREEZE_NAME}</h2>
        <p className="oh-freeze-state" role="status">{
          now === "checking" ? "Checking the payment freeze…"
          : now === "unknown" ? "Could not check the payment freeze. Oasward will not release payments until it can be checked."
          : now === "mismatch" ? `The two freezes disagree: the company records say ${st !== "checking" && st !== "failed" && st.database === "on" ? "frozen" : "not frozen"}, the bill book says ${st !== "checking" && st !== "failed" && st.billBook ? "frozen" : "not frozen"}. Oasward treats payments as frozen until you choose.`
          : now === "on" ? "Freeze on: Oasward-managed payments cannot be released."
          : "Freeze off: payments follow your normal approvals."}</p>
        <p className="oh-freeze-note">{
          now === "unknown" || now === "checking" || now === "mismatch" ? "A payment already sent to the bank cannot be recalled, and payments made outside Oasward are not stopped."
          : cover === "database" ? "Stops Oasward-managed payment releases in the bill book and the company records. Does not stop payments made outside Oasward, and cannot recall a payment the bank already has."
          : "Stops bill releases in the bill book only. Payments in the company records are not covered right now. Does not stop payments made outside Oasward."}</p>
      </div>
      {button}
      {dialog}
    </div>
  );
}
