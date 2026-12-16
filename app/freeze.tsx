"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The one payment-freeze control. Every screen that offers the freeze uses this, so the name,
 * the confirmation and the wording are the same everywhere.
 *
 * What it really does (lib/ledger.ts releaseBlock): while the freeze is on, no bill can be released
 * from the owner screens. It does not touch payments in the company records (Payments held for you,
 * payables), because those run on the newer records, which do not read this flag yet. The wording
 * below says so, and must keep saying so until that is connected.
 */
export const FREEZE_NAME = "Payment freeze";

export function FreezeControl({
  frozen,
  company,
  onFreeze,
  compact = false,
}: {
  frozen: boolean;
  company: string;
  onFreeze: (on: boolean) => void;
  /** Button only, for the Command centre and the old Home. Same dialog, same words. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); back.current?.focus(); };
  }, [open]);
  useEffect(() => { setBusy(false); setOpen(false); }, [frozen]);
  const confirm = () => { if (busy) return; setBusy(true); onFreeze(!frozen); };
  const who = company || "this company";

  const button = (
    <button type="button" ref={back} className={frozen ? "oh-btn" : "oh-btn oh-danger"} onClick={() => setOpen(true)} aria-haspopup="dialog">
      {frozen ? "Lift the payment freeze…" : "Freeze payments…"}
    </button>
  );
  const dialog = open ? (
    <div className="oh-scrim" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div className="oh-dialog" role="alertdialog" aria-modal="true" aria-labelledby="oh-fz-title" aria-describedby="oh-fz-body">
        <h2 id="oh-fz-title">{frozen ? "Lift the payment freeze?" : "Freeze payments?"}</h2>
        <div id="oh-fz-body">
          {frozen ? (
            <ul>
              <li>Only {who}. No other company is affected.</li>
              <li>Bills can be released again. Each one still needs every answer and approval it needed before.</li>
              <li>Only the owner (chairman) can lift it. Nobody else can, and no employee can remove it.</li>
              <li>The change is written to the record.</li>
            </ul>
          ) : (
            <ul>
              <li>Only {who}. No other company is affected.</li>
              <li><b>Stops:</b> every bill release on the owner screens, until you lift the freeze.</li>
              <li><b>Already released or sent:</b> not called back. A bill that was approved but not yet released waits until you lift the freeze.</li>
              <li><b>Does not stop:</b> a payment made from the bank app, a branch or a standing order. The bank is not frozen.</li>
              <li><b>Does not stop yet:</b> payments handled in the company records, such as Payments held for you. Review those separately.</li>
              <li>Only the owner (chairman) can freeze or lift it. No employee can remove it. It uses your current signed-in session and does not ask for a fresh sign-in or a written reason.</li>
              <li>The change is written to the record.</li>
            </ul>
          )}
        </div>
        <div className="oh-dialog-actions">
          <button type="button" ref={first} className="oh-btn" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className={frozen ? "oh-btn primary" : "oh-btn oh-danger solid"} onClick={confirm} disabled={busy} aria-busy={busy}>
            {busy ? "Working…" : frozen ? "Yes, lift the freeze" : "Yes, freeze payments"}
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
        <p className="oh-freeze-state" role="status">{frozen ? "Freeze on: bills cannot be released." : "Freeze off: bills follow your normal approvals."}</p>
        <p className="oh-freeze-note">Stops bill releases here. It does not stop the bank, or payments in the company records.</p>
      </div>
      {button}
      {dialog}
    </div>
  );
}
