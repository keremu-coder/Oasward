"use client";

import { useEffect, useMemo, useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import CompanyLookup from "./company-lookup";
import StaffAdmin from "./staff-admin";

type Session = {
  id: string;
  email: string;
  displayName: string;
  authenticatedAt: string;
  expiresAt: string;
};

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return await response.json().catch(() => ({})) as Record<string, unknown>;
}

export default function SupportConsole() {
  const [session, setSession] = useState<Session | null>(null);
  const [invitation, setInvitation] = useState("");
  useEffect(() => {
    // An emailed link carries the token after "#". Take it, then remove it from the address bar and history entry.
    const hit = /^#invite=([A-Za-z0-9_-]{20,100})$/.exec(window.location.hash);
    if (hit) {
      setInvitation(hit[1]);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const fresh = useMemo(() => session
    ? Date.now() - new Date(session.authenticatedAt).getTime() < 10 * 60 * 1000
    : false, [session]);

  async function refreshSession() {
    const response = await fetch("/api/support-auth/session", { cache: "no-store", credentials: "same-origin" });
    const data = await readJson(response);
    if (response.ok && data.session) setSession(data.session as Session);
    else setSession(null);
  }

  useEffect(() => {
    let active = true;
    fetch("/api/support-auth/session", { cache: "no-store", credentials: "same-origin" })
      .then(readJson)
      .then((data) => { if (active && data.session) setSession(data.session as Session); })
      .catch(() => { if (active) setMessage("The support service is not reachable."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function signIn() {
    setBusy(true);
    setMessage("");
    try {
      const optionsResponse = await fetch("/api/support-auth/login/options", { method: "POST", credentials: "same-origin" });
      const optionsData = await readJson(optionsResponse);
      if (!optionsResponse.ok || !optionsData.options) throw new Error(String(optionsData.error || "Could not start passkey sign-in."));
      const response = await startAuthentication({
        optionsJSON: optionsData.options as Parameters<typeof startAuthentication>[0]["optionsJSON"],
      });
      const verifyResponse = await fetch("/api/support-auth/login/verify", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ response }),
      });
      const verifyData = await readJson(verifyResponse);
      if (!verifyResponse.ok) throw new Error(String(verifyData.error || "Passkey sign-in failed."));
      await refreshSession();
      setMessage("Your passkey was verified.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Passkey sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function enroll() {
    const token = invitation.trim();
    if (!token) { setMessage("Enter the invitation token from an Oasward administrator."); return; }
    setBusy(true);
    setMessage("");
    try {
      const optionsResponse = await fetch("/api/support-auth/register/options", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ invitation: token }),
      });
      const optionsData = await readJson(optionsResponse);
      if (!optionsResponse.ok || !optionsData.options) throw new Error(String(optionsData.error || "Could not start passkey enrollment."));
      const response = await startRegistration({
        optionsJSON: optionsData.options as Parameters<typeof startRegistration>[0]["optionsJSON"],
      });
      const verifyResponse = await fetch("/api/support-auth/register/verify", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ response }),
      });
      const verifyData = await readJson(verifyResponse);
      if (!verifyResponse.ok) throw new Error(String(verifyData.error || "Passkey enrollment failed."));
      setInvitation("");
      await refreshSession();
      setMessage("Your Oasward staff passkey is registered.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Passkey enrollment failed.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/support-auth/logout", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Could not end the support session.");
      setSession(null);
      setMessage("You are signed out.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell" style={{ maxWidth: 680, paddingTop: 28 }}>
      <header style={{ marginBottom: 20 }}>
        <p className="eyebrow">Oasward internal access</p>
        <h1 style={{ margin: "5px 0", fontSize: 30, letterSpacing: "-0.04em" }}>Platform Support</h1>
        <p style={{ margin: 0, color: "var(--soft)" }}>A separate staff identity. Customer accounts and staff accounts never share credentials.</p>
      </header>
      {loading ? <section className="hero"><p>Checking your support session…</p></section> : session ? (
        <>
        <section className="hero">
          <p className="kicker">Authenticated operator</p>
          <h2 style={{ fontSize: 28 }}>{session.displayName}</h2>
          <p>{session.email}</p>
          <p style={{ marginTop: 12, fontSize: 13 }}>
            {fresh ? "Passkey verification is recent." : "Passkey verification is older than 10 minutes. Re-authenticate before customer-data access."}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
            <button className="ghost" disabled={busy} onClick={signIn}>{busy ? "Waiting…" : "Re-authenticate with passkey"}</button>
            <button className="ghost" disabled={busy} onClick={signOut}>Sign out</button>
          </div>
          <p className="fine">Session expires {new Date(session.expiresAt).toLocaleString()}.</p>
        </section>
        <CompanyLookup onNeedPasskey={signIn} key={`lookup-${session.authenticatedAt}`} />
        <StaffAdmin onNeedPasskey={signIn} key={session.authenticatedAt} />
        </>
      ) : (
        <>
          <section className="hero">
            <p className="kicker">Staff sign-in</p>
            <h2 style={{ fontSize: 28 }}>Use your passkey</h2>
            <p>No email or password is requested. Your registered passkey identifies your staff account.</p>
            <button className="ghost" disabled={busy} onClick={signIn}>{busy ? "Waiting for passkey…" : "Sign in with passkey"}</button>
          </section>
          <section style={{ border: "1px solid var(--line)", borderRadius: 20, padding: 18, background: "var(--card)" }}>
            <p className="eyebrow">Invite-only enrollment</p>
            <h2 style={{ margin: "5px 0 8px", fontSize: 21 }}>Register a staff passkey</h2>
            <p style={{ color: "var(--soft)", marginTop: 0 }}>You need a valid invitation from an authorized Oasward administrator.</p>
            <label htmlFor="support-invitation" style={{ display: "block", fontSize: 14, fontWeight: 600, marginBottom: 6 }}>Invitation token</label>
            <input id="support-invitation" type="password" autoComplete="off" value={invitation}
              onChange={(event) => setInvitation(event.target.value)} placeholder="Paste your invitation token"
              style={{ width: "100%", padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 12, background: "var(--field)" }} />
            <button className="ghost" disabled={busy || !invitation.trim()} onClick={enroll} style={{ marginTop: 12 }}>
              {busy ? "Registering passkey…" : "Enroll passkey"}
            </button>
          </section>
        </>
      )}
      <section style={{ marginTop: 18, padding: 16, borderRadius: 16, background: "var(--tray)", color: "var(--soft)", fontSize: 14 }}>
        <strong style={{ color: "var(--ink)" }}>Customer-data boundary</strong>
        <p style={{ margin: "6px 0 0" }}>This workspace does not expose customer records. Every future customer-data read must pass the customer's active, owner-approved support grant.</p>
      </section>
      {message && <p role="status" aria-live="polite" style={{ marginTop: 14, color: "var(--soft)" }}>{message}</p>}
    </main>
  );
}
