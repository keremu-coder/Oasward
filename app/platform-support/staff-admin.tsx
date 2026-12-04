"use client";

import { useCallback, useEffect, useState } from "react";
import { startRegistration } from "@simplewebauthn/browser";

type Operator = { id: string; email: string; displayName: string; status: string; createdAt: string; passkeys: number };
type Invite = { id: string; email: string; displayName: string; expiresAt: string; createdAt: string };
type Passkey = { id: string; createdAt: string; lastUsedAt: string | null };
type Activity = { kind: string; by: string; target: string | null; at: string };
type Overview = { me: string; operators: Operator[]; invites: Invite[]; passkeys: Passkey[]; events: Activity[] };

const WORDS: Record<string, string> = {
  invite_issued: "invited someone", invite_cancelled: "cancelled an invitation", operator_suspended: "suspended",
  operator_revoked: "revoked", passkey_added: "added a passkey", passkey_removed: "removed a passkey",
};
const card = { border: "1px solid var(--line)", borderRadius: 20, padding: 18, background: "var(--card)", marginTop: 18 } as const;
const field = { width: "100%", padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 12, background: "var(--field)" } as const;
const label = { display: "block", fontSize: 14, fontWeight: 600, margin: "10px 0 6px" } as const;

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return await response.json().catch(() => ({})) as Record<string, unknown>;
}

/** Staff administration for an administrator who is signed in. Every change is checked again by the database, which wants a passkey check from the last 10 minutes. */
export default function StaffAdmin({ onNeedPasskey }: { onNeedPasskey: () => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [hours, setHours] = useState("24");
  const [token, setToken] = useState("");
  const [sendEmail, setSendEmail] = useState(true);

  const load = useCallback(async () => {
    const response = await fetch("/api/support-auth/staff", { cache: "no-store", credentials: "same-origin" });
    const body = await readJson(response);
    if (response.ok && body.value) setData(body.value as Overview);
    else setMessage(String(body.error || "Could not load staff."));
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function change(payload: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/support-auth/staff", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
      });
      const body = await readJson(response);
      if (!response.ok) {
        setMessage(String(body.error || "That did not work. Nothing was changed."));
        if (body.stale === true) onNeedPasskey();
        return false;
      }
      if (payload.action === "invite") {
        const value = body.value as { token?: string; emailed?: boolean } | undefined;
        setToken(String(value?.token || ""));
        if (payload.sendEmail === true && value?.emailed !== true) {
          setMessage("The invitation was made, but the email could not be sent. Give the token below to that person another way, or cancel the invitation.");
          await load();
          return true;
        }
        if (value?.emailed === true) { setMessage("Invitation emailed. It works once and stops after the time you chose."); await load(); return true; }
      }
      setMessage(done);
      await load();
      return true;
    } finally { setBusy(false); }
  }

  async function invite() {
    setToken("");
    const ok = await change({ action: "invite", email, displayName: name, hours: Number(hours), sendEmail }, "Invitation made. Give the token to that person now; it is shown once.");
    if (ok) { setEmail(""); setName(""); }
  }

  async function addPasskey() {
    setBusy(true);
    setMessage("");
    try {
      const optionsResponse = await fetch("/api/support-auth/staff/passkey", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ step: "options" }),
      });
      const optionsBody = await readJson(optionsResponse);
      if (!optionsResponse.ok || !optionsBody.options) {
        setMessage(String(optionsBody.error || "Could not start adding a passkey."));
        if (optionsBody.stale === true) onNeedPasskey();
        return;
      }
      const response = await startRegistration({ optionsJSON: optionsBody.options as Parameters<typeof startRegistration>[0]["optionsJSON"] });
      const verifyResponse = await fetch("/api/support-auth/staff/passkey", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ step: "verify", response }),
      });
      const verifyBody = await readJson(verifyResponse);
      if (!verifyResponse.ok) { setMessage(String(verifyBody.error || "The passkey could not be added.")); return; }
      setMessage("Passkey added.");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The passkey could not be added.");
    } finally { setBusy(false); }
  }

  if (!data) return <section style={card}><p style={{ margin: 0 }}>{message || "Loading staff…"}</p></section>;
  const others = data.operators.filter((operator) => operator.id !== data.me);

  return (
    <>
      <section style={card} aria-labelledby="staff-heading">
        <p className="eyebrow">Staff</p>
        <h2 id="staff-heading" style={{ margin: "5px 0 8px", fontSize: 21 }}>Who has staff access</h2>
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 10 }}>
          {data.operators.map((operator) => (
            <li key={operator.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
              <strong>{operator.displayName}{operator.id === data.me ? " (you)" : ""}</strong>
              <div style={{ color: "var(--soft)", fontSize: 14 }}>{operator.email} · {operator.status} · {operator.passkeys} passkey{operator.passkeys === 1 ? "" : "s"}</div>
              {operator.id !== data.me && operator.status === "active" && (
                <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                  <button className="ghost" disabled={busy} onClick={() => { if (window.confirm(`Suspend ${operator.displayName}? Their sessions end now.`)) void change({ action: "status", id: operator.id, status: "suspended" }, `${operator.displayName} is suspended.`); }}>Suspend</button>
                  <button className="ghost" disabled={busy} onClick={() => { if (window.confirm(`Revoke ${operator.displayName} for good? This cannot be undone.`)) void change({ action: "status", id: operator.id, status: "revoked" }, `${operator.displayName} is revoked.`); }}>Revoke</button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {others.length === 0 && <p className="fine">You are the only staff member. Invite a second administrator so a lost phone cannot lock everyone out.</p>}
      </section>

      <section style={card} aria-labelledby="invite-heading">
        <p className="eyebrow">Invite</p>
        <h2 id="invite-heading" style={{ margin: "5px 0 8px", fontSize: 21 }}>Add a staff member</h2>
        <label htmlFor="invite-email" style={label}>Email</label>
        <input id="invite-email" type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} style={field} />
        <label htmlFor="invite-name" style={label}>Name</label>
        <input id="invite-name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} style={field} />
        <label htmlFor="invite-hours" style={label}>Valid for</label>
        <select id="invite-hours" value={hours} onChange={(event) => setHours(event.target.value)} style={field}>
          <option value="1">1 hour</option><option value="24">24 hours</option><option value="72">72 hours</option>
        </select>
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, fontSize: 14 }}>
          <input type="checkbox" checked={sendEmail} onChange={(event) => setSendEmail(event.target.checked)} />
          Email the invitation to this person
        </label>
        <p className="fine">Email is not a private channel. Whoever opens the link first can register, so keep the time short and cancel anything unused. Untick this to show the token here instead and hand it over in person.</p>
        <button className="ghost" disabled={busy || !email.trim() || !name.trim()} onClick={invite} style={{ marginTop: 12 }}>{sendEmail ? "Send invitation" : "Make invitation"}</button>
        {token && (
          <div role="status" style={{ marginTop: 14, padding: 12, borderRadius: 12, background: "var(--tray)" }}>
            <strong>Invitation token (shown once)</strong>
            <p style={{ wordBreak: "break-all", fontFamily: "ui-monospace, monospace", fontSize: 14 }}>{token}</p>
            <button className="ghost" onClick={() => { void navigator.clipboard?.writeText(token); setMessage("Token copied."); }}>Copy token</button>
            <p className="fine">Give it to them in person or by a different channel from their email. They open this page, paste it, and register a passkey on their own phone.</p>
          </div>
        )}
        {data.invites.length > 0 && (
          <>
            <h3 style={{ fontSize: 16, margin: "18px 0 6px" }}>Open invitations</h3>
            <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
              {data.invites.map((item) => (
                <li key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                  <span>{item.displayName} · {item.email}<br /><span className="fine">expires {new Date(item.expiresAt).toLocaleString()}</span></span>
                  <button className="ghost" disabled={busy} onClick={() => void change({ action: "cancel", id: item.id }, "Invitation cancelled.")}>Cancel</button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section style={card} aria-labelledby="keys-heading">
        <p className="eyebrow">Your passkeys</p>
        <h2 id="keys-heading" style={{ margin: "5px 0 8px", fontSize: 21 }}>Sign-in on this and other devices</h2>
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
          {data.passkeys.map((key, index) => (
            <li key={key.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
              <span>Passkey {index + 1}<br /><span className="fine">added {new Date(key.createdAt).toLocaleDateString()}{key.lastUsedAt ? ` · used ${new Date(key.lastUsedAt).toLocaleDateString()}` : ""}</span></span>
              <button className="ghost" disabled={busy || data.passkeys.length < 2} onClick={() => { if (window.confirm("Remove this passkey?")) void change({ action: "remove_passkey", credentialId: key.id }, "Passkey removed."); }}>Remove</button>
            </li>
          ))}
        </ul>
        <button className="ghost" disabled={busy || data.passkeys.length >= 5} onClick={addPasskey} style={{ marginTop: 12 }}>{busy ? "Waiting…" : "Add another passkey"}</button>
        <p className="fine">A second passkey on another device is your way back in if you lose this phone. The last passkey cannot be removed.</p>
      </section>

      <section style={card} aria-labelledby="log-heading">
        <p className="eyebrow">Record</p>
        <h2 id="log-heading" style={{ margin: "5px 0 8px", fontSize: 21 }}>Recent staff actions</h2>
        {data.events.length === 0 ? <p className="fine">Nothing yet.</p> : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6, fontSize: 14 }}>
            {data.events.map((event, index) => (
              <li key={index}>{new Date(event.at).toLocaleString()} · {event.by} {WORDS[event.kind] || event.kind}{event.target && event.target !== event.by ? ` ${event.target}` : ""}</li>
            ))}
          </ul>
        )}
      </section>
      {message && <p role="status" aria-live="polite" style={{ marginTop: 14, color: "var(--soft)" }}>{message}</p>}
    </>
  );
}
