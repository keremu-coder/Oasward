"use client";

import { useEffect, useState } from "react";

/** The chief executive of a company changes their own sign-in code. Shown to no one else. */
export function CeoCodePanel() {
  const [mine, setMine] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch("/api/enter", { cache: "no-store" })
      .then((res) => res.json())
      .then((door) => setMine(door?.person?.id === "ceo"))
      .catch(() => setMine(false));
  }, []);

  async function change() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/enter/seat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "ceo", current, code: next }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "That did not work.");
        return;
      }
      setDone(true);
    } catch {
      setMessage("The server could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  if (!mine) return null;
  if (done) {
    return (
      <div className="reg-card" role="status">
        <p className="reg-hint">Your code was changed. Every device was signed out. Reload and sign in with the new code.</p>
      </div>
    );
  }
  return (
    <form className="reg-card" onSubmit={(event) => { event.preventDefault(); void change(); }}>
      <p className="reg-hint"><strong>Your sign-in code.</strong> Change it any time. If the owner of the install set a temporary code for you, change it now.</p>
      <div className="reg-field">
        <label htmlFor="ceo-current">Current code</label>
        <input id="ceo-current" type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
      </div>
      <div className="reg-field">
        <label htmlFor="ceo-next">New code</label>
        <input id="ceo-next" type="password" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} />
        <small>At least 8 characters. Only you will know it.</small>
      </div>
      <button type="submit" className="primary" disabled={busy || !current || next.length < 8}>{busy ? "Changing…" : "Change my code"}</button>
      {message ? <p className="reg-error" role="alert">{message}</p> : null}
    </form>
  );
}
