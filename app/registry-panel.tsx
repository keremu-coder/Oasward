"use client";

import { useEffect, useState } from "react";

type Row = {
  id: string;
  company: string;
  ceoName: string;
  contact: string;
  status: "invited" | "pending" | "approved" | "rejected" | "revoked" | "live";
  madeAt: string;
  expiresAt: string;
  sent?: { ceoName: string; contact: string; rc: string; at: string };
  note?: string;
};

const WORDS: Record<Row["status"], string> = {
  invited: "Invited, not used yet",
  pending: "Used, waiting for you",
  approved: "Approved, not started",
  rejected: "Rejected",
  revoked: "Revoked",
  live: "Running",
};

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** The owner's list of company registrations: invite one company, check who used the invitation, approve, reject or revoke, then start it. */
export function RegistryPanel() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [allowed, setAllowed] = useState(true);
  const [company, setCompany] = useState("");
  const [ceoName, setCeoName] = useState("");
  const [contact, setContact] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [temp, setTemp] = useState("");
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [shown, setShown] = useState<{ company: string; key: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch("/api/registry", { cache: "no-store" }).catch(() => null);
    if (!res) return;
    if (res.status === 403) {
      setAllowed(false);
      return;
    }
    if (res.ok) setRows(((await res.json()) as { items: Row[] }).items);
  }

  useEffect(() => {
    void load();
  }, []);

  async function post(body: Record<string, string>) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/registry", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "That did not work.");
        return null;
      }
      return data as { code?: string; expiresAt?: string; ok?: boolean; signIn?: string };
    } catch {
      setMessage("The server could not be reached.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function invite() {
    const done = await post({ action: "invite", company, ceoName, contact });
    if (!done?.code) return;
    setShown({ company: company.trim(), key: done.code, expiresAt: done.expiresAt ?? "" });
    setCompany("");
    setCeoName("");
    setContact("");
    await load();
  }

  async function decide(id: string, action: "approve" | "reject" | "revoke" | "start") {
    const done = await post({ action, id, code, note });
    if (!done) return;
    setCode("");
    setNote("");
    setMessage(
      action === "start"
        ? `The company was started. Send its chief executive this link: ${typeof window === "undefined" ? "" : window.location.origin}${typeof done.signIn === "string" ? done.signIn : ""} They sign in with the code they chose themselves.`
        : "Done.",
    );
    await load();
  }

  async function resetCeo(id: string) {
    const done = await post({ action: "reset-ceo", id, code, temporary: temp });
    if (!done) return;
    setCode("");
    setTemp("");
    setResetFor(null);
    setMessage("A temporary code was set. Tell the chief executive in person or on a call. They must change it as soon as they sign in.");
  }

  if (!allowed) return null;

  return (
    <div className="actions">
      <p>
        <strong>Company registrations.</strong> No company joins because someone found the website. You invite one named company and one named person. The invitation works once, with that person&apos;s own email or phone, and ends in 14 days. When they use it the company waits here. Nothing opens until you check who they are and approve it with your owner code.
      </p>
      {shown ? (
        <div className="notice">
          <p>
            Invitation for {shown.company}. Give it to the chief executive yourself, in person or on a call. It is shown once and is not stored. It ends {shown.expiresAt ? when(shown.expiresAt) : "in 14 days"}.
          </p>
          <p style={{ fontFamily: "monospace", fontSize: "1.2em", wordBreak: "break-all", userSelect: "all" }}>{shown.key}</p>
          <p>They use it at oasward.com/register with the same email or phone you wrote here.</p>
          <button type="button" onClick={() => setShown(null)}>
            I gave it to them
          </button>
        </div>
      ) : (
        <>
          <div className="reg-field">
            <label htmlFor="inv-company">Company name</label>
            <input id="inv-company" value={company} onChange={(event) => setCompany(event.target.value)} autoComplete="off" />
            <small>As registered with the Corporate Affairs Commission.</small>
          </div>
          <div className="reg-field">
            <label htmlFor="inv-ceo">Chief executive&apos;s full name</label>
            <input id="inv-ceo" value={ceoName} onChange={(event) => setCeoName(event.target.value)} autoComplete="off" />
          </div>
          <div className="reg-field">
            <label htmlFor="inv-contact">Their own email or phone</label>
            <input id="inv-contact" value={contact} onChange={(event) => setContact(event.target.value)} autoComplete="off" />
            <small>They must use this same one when they register.</small>
          </div>
          <button type="button" className="primary" disabled={busy || !company || !ceoName || !contact} onClick={() => void invite()}>
            Make an invitation
          </button>
        </>
      )}
      {rows && rows.length > 0 ? (
        <>
          <div className="reg-field">
            <label htmlFor="inv-code">Your owner code</label>
            <input id="inv-code" type="password" autoComplete="off" value={code} onChange={(event) => setCode(event.target.value)} />
            <small>Needed to approve a company.</small>
          </div>
          <div className="reg-field">
            <label htmlFor="inv-note">What you checked</label>
            <input id="inv-note" value={note} onChange={(event) => setNote(event.target.value)} />
            <small>Kept with the record.</small>
          </div>
        </>
      ) : null}
      {(rows ?? []).map((row) => (
        <div key={row.id} className="notice">
          <p>
            <strong>{row.company}</strong> · {WORDS[row.status]}
          </p>
          <p>
            Invited: {row.ceoName}, {row.contact}.
            {row.sent ? ` They wrote: ${row.sent.ceoName}, registration number ${row.sent.rc}, on ${when(row.sent.at)}. Check this number on the Corporate Affairs Commission register and call the person on a number you already trust before you approve.` : ""}
            {row.status === "invited" ? ` Ends ${when(row.expiresAt)}.` : ""}
            {row.note ? ` Note: ${row.note}` : ""}
          </p>
          {row.status === "pending" ? (
            <>
              <button type="button" className="primary" disabled={busy || !code} onClick={() => void decide(row.id, "approve")}>
                Approve
              </button>{" "}
              <button type="button" disabled={busy} onClick={() => void decide(row.id, "reject")}>
                Reject
              </button>
            </>
          ) : null}
          {row.status === "invited" ? (
            <button type="button" disabled={busy} onClick={() => void decide(row.id, "revoke")}>
              Cancel this invitation
            </button>
          ) : null}
          {row.status === "live" ? (
            resetFor === row.id ? (
              <>
                <div className="reg-field">
                  <label htmlFor="inv-temp">Temporary code for the chief executive</label>
                  <input id="inv-temp" type="password" autoComplete="off" value={temp} onChange={(event) => setTemp(event.target.value)} />
                  <small>At least 8 characters. Your owner code above is needed. Give it to them yourself. They change it after signing in.</small>
                </div>
                <button type="button" className="primary" disabled={busy || !code || temp.length < 8} onClick={() => void resetCeo(row.id)}>
                  Set temporary code
                </button>{" "}
                <button type="button" onClick={() => { setResetFor(null); setTemp(""); }}>Cancel</button>
              </>
            ) : (
              <button type="button" disabled={busy} onClick={() => setResetFor(row.id)}>
                Chief executive lost their code
              </button>
            )
          ) : null}
          {row.status === "approved" ? (
            <>
              <button type="button" className="primary" disabled={busy} onClick={() => void decide(row.id, "start")}>
                Start the company
              </button>{" "}
              <button type="button" disabled={busy} onClick={() => void decide(row.id, "revoke")}>
                Revoke
              </button>
            </>
          ) : null}
        </div>
      ))}
      {message ? <p className="notice">{message}</p> : null}
    </div>
  );
}
