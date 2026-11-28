"use client";

import { useEffect, useState } from "react";

type View = { hasKey: boolean; madeAt: string | null; waiting: { startedAt: string; readyAt: string } | null };

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** The owner's recovery key: make it, see whether someone has started using it, and cancel that. The key is shown once. */
export function RecoveryPanel() {
  const [view, setView] = useState<View | null>(null);
  const [code, setCode] = useState("");
  const [shown, setShown] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch("/api/enter/recovery", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setView((await res.json()) as View);
  }

  useEffect(() => {
    void load();
  }, []);

  async function post(body: Record<string, string>) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/enter/recovery", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "That did not work.");
        return null;
      }
      return data as { key?: string; ok?: boolean };
    } catch {
      setMessage("The server could not be reached.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function make() {
    const done = await post({ action: "make", code });
    if (!done?.key) return;
    setShown(done.key);
    setCode("");
    await load();
  }

  async function cancel() {
    const done = await post({ action: "cancel" });
    if (!done) return;
    setMessage("The recovery was cancelled. If the key may have been seen, make a new one.");
    await load();
  }

  return (
    <div className="actions">
      <p>
        <strong>Recovery key.</strong> For the day you lose every phone and every paper code. Make one long key, write it on paper, and keep it away from the house. It does not open the seat at once: it starts a wait of at least 72 hours, you are told, and you can cancel.
      </p>
      {view?.waiting ? (
        <div className="notice">
          <p>
            Someone used the recovery key on {when(view.waiting.startedAt)}. The seat can be taken after {when(view.waiting.readyAt)}. If this was not you, cancel it now, then make a new key.
          </p>
          <button type="button" className="primary" disabled={busy} onClick={() => void cancel()}>
            Cancel this recovery
          </button>
        </div>
      ) : null}
      {shown ? (
        <div className="notice">
          <p>Write this down now. It is not shown again and is not stored anywhere in the system.</p>
          <p style={{ fontFamily: "monospace", fontSize: "1.2em", wordBreak: "break-all", userSelect: "all" }}>{shown}</p>
          <button type="button" onClick={() => setShown("")}>
            I wrote it down
          </button>
        </div>
      ) : (
        <>
          <p>{view?.hasKey ? `A recovery key was made on ${view.madeAt ? when(view.madeAt) : "an earlier day"}. Making a new one stops the old one.` : "No recovery key has been made yet."}</p>
          <input
            className="counter"
            type="password"
            autoComplete="off"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="Your owner code, to confirm"
            aria-label="Owner code to confirm"
          />
          <button type="button" disabled={busy || !code} onClick={() => void make()}>
            {view?.hasKey ? "Make a new recovery key" : "Make the recovery key"}
          </button>
        </>
      )}
      {message ? <p className="notice">{message}</p> : null}
    </div>
  );
}
