"use client";

import { useCallback, useEffect, useState } from "react";

type Access = { required: boolean; until: number | null };

/** The chief executive of a company allows, or takes back, the install owner's access to this company. Shown to no one else, and only when the install asks for it. */
export function OwnerAccessPanel() {
  const [access, setAccess] = useState<Access | null>(null);
  const [hours, setHours] = useState("24");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/company", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      setAccess(res.ok && data?.ownerAccess ? (data.ownerAccess as Access) : null);
    } catch {
      setAccess(null);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function send(ownerAccess: { hours: number } | { revoke: true }) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/company", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ownerAccess }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setMessage(String(data.error ?? "That did not work."));
      else await load();
    } catch {
      setMessage("The server could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  if (!access || !access.required) return null;
  const open = access.until !== null && access.until > Date.now();
  return (
    <div className="reg-card">
      <p className="reg-hint">
        <strong>Install owner access.</strong> The owner of this install cannot open your company's books unless you allow it. Each permission is for a limited time, is written in your audit trail, and you can take it back at any time.
      </p>
      {open ? (
        <>
          <p className="reg-hint">Allowed until {new Date(access.until as number).toLocaleString()}.</p>
          <button type="button" className="primary" disabled={busy} onClick={() => void send({ revoke: true })}>Take it back now</button>
        </>
      ) : (
        <>
          <div className="reg-field">
            <label htmlFor="owner-access-hours">Allow for</label>
            <select id="owner-access-hours" value={hours} onChange={(event) => setHours(event.target.value)}>
              <option value="1">1 hour</option>
              <option value="4">4 hours</option>
              <option value="24">24 hours</option>
              <option value="72">72 hours</option>
            </select>
          </div>
          <button type="button" className="primary" disabled={busy} onClick={() => void send({ hours: Number(hours) })}>Allow the install owner</button>
        </>
      )}
      {message ? <p className="reg-error" role="alert">{message}</p> : null}
    </div>
  );
}
