"use client";

import { useState } from "react";

const card = { border: "1px solid var(--line)", borderRadius: 20, padding: 18, background: "var(--card)", marginTop: 18 } as const;
const field = { width: "100%", padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 12, background: "var(--field)" } as const;
const label = { display: "block", fontSize: 14, fontWeight: 600, margin: "10px 0 6px" } as const;

/** Looks at one company's counts. It works only when that company has given permission; every attempt is recorded in the company's audit trail. */
export default function CompanyLookup({ onNeedPasskey }: { onNeedPasskey: () => void }) {
  const [company, setCompany] = useState("");
  const [scope, setScope] = useState("diagnostics");
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  async function look() {
    setBusy(true);
    setMessage("");
    setResult(null);
    try {
      const response = await fetch("/api/support-auth/company", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ company, scope, purpose }),
      });
      const body = (await response.json().catch(() => ({}))) as { value?: Record<string, unknown>; error?: string };
      if (!response.ok || !body.value) {
        setMessage(body.error || "That did not work.");
        if (response.status === 403) onNeedPasskey();
        return;
      }
      setResult(body.value);
    } finally { setBusy(false); }
  }

  return (
    <section style={card} aria-labelledby="company-lookup">
      <p className="kicker">Customer support</p>
      <h2 id="company-lookup" style={{ fontSize: 22 }}>Look at a company</h2>
      <p className="fine">Shows counts only. It works only when the company has given permission, and every attempt is written to its audit trail.</p>
      <label style={label} htmlFor="lookup-company">Company reference</label>
      <input id="lookup-company" style={field} value={company} onChange={(event) => setCompany(event.target.value)} autoComplete="off" />
      <label style={label} htmlFor="lookup-scope">What to look at</label>
      <select id="lookup-scope" style={field} value={scope} onChange={(event) => setScope(event.target.value)}>
        <option value="diagnostics">Health check (audit trail and open holds)</option>
        <option value="read_summary">Account summary (members and holds)</option>
      </select>
      <label style={label} htmlFor="lookup-purpose">Why you need this</label>
      <input id="lookup-purpose" style={field} value={purpose} onChange={(event) => setPurpose(event.target.value)} maxLength={300} autoComplete="off" />
      <div style={{ marginTop: 14 }}><button className="ghost" disabled={busy} onClick={look}>{busy ? "Checking…" : "Look"}</button></div>
      {message ? <p role="status" style={{ marginTop: 12 }}>{message}</p> : null}
      {result ? (
        <dl style={{ marginTop: 14 }}>
          {Object.entries(result).map(([key, value]) => (
            <div key={key} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", borderTop: "1px solid var(--line)" }}>
              <dt>{key.replace(/_/g, " ")}</dt><dd>{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
