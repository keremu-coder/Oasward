"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Grant = { id: string; scope: string; reason: string; startsAt: string; expiresAt: string; revokedAt: string | null; state: string };

const SCOPE_WORDS: Record<string, string> = {
  diagnostics: "Diagnostics: support may read your support report (counts and yes/no answers) without asking you to send it.",
  read_summary: "Summary: the same, plus totals by status. Never names, amounts, bill numbers or notes.",
};

export default function Panel() {
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [notice, setNotice] = useState("");
  const [scope, setScope] = useState("diagnostics");
  const [hours, setHours] = useState("2");
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/support/access", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setNotice(data.error ?? "That did not open.");
        setGrants([]);
        return;
      }
      setGrants(data.grants);
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // One request at a time, so a double tap cannot send twice.
  async function once(job: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      await job();
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function give(event: React.FormEvent) {
    event.preventDefault();
    await once(async () => {
      setNotice("");
      try {
        const response = await fetch("/api/support/access", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scope, hours: Number(hours), reason, code }),
        });
        const data = await response.json();
        if (!response.ok) {
          setNotice(data.error ?? "That did not work. Nothing was changed.");
          return;
        }
        setCode("");
        setReason("");
        setNotice("Permission recorded. It ends by itself when the time is up.");
        await load();
      } catch {
        setNotice("The signal is slow. Nothing was changed. Try again.");
      }
    });
  }

  async function end(id: string) {
    await once(async () => {
      setNotice("");
      try {
        const response = await fetch("/api/support/access", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
        const data = await response.json();
        setNotice(response.ok ? "Permission ended." : (data.error ?? "That did not work."));
        await load();
      } catch {
        setNotice("The signal is slow. Try again.");
      }
    });
  }

  const field = { display: "block", width: "100%", padding: "12px", margin: "6px 0 14px", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", boxSizing: "border-box" } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "12px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });

  return (
    <div>
      <form onSubmit={give}>
        <h2 style={{ fontSize: 18 }}>Give permission</h2>
        <label>What support may look at
          <select style={field} value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="diagnostics">Diagnostics</option>
            <option value="read_summary">Summary</option>
          </select>
        </label>
        <p style={{ marginTop: -8 }}>{SCOPE_WORDS[scope]}</p>
        <label>For how long
          <select style={field} value={hours} onChange={(event) => setHours(event.target.value)}>
            {[1, 2, 4, 8, 24].map((n) => <option key={n} value={n}>{n} {n === 1 ? "hour" : "hours"}</option>)}
          </select>
        </label>
        <label>Why (10 to 300 characters)
          <textarea style={field} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} />
        </label>
        <label>Your six numbers, typed now
          <input style={field} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} />
        </label>
        <button style={button} type="submit" disabled={sending}>{sending ? "Working..." : "Give permission"}</button>
      </form>
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      <h2 style={{ fontSize: 18 }}>Permissions given</h2>
      {grants === null ? <p>Loading...</p> : grants.length === 0 ? <p>None yet.</p> : grants.map((grant) => (
        <div key={grant.id} style={{ border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "10px 0" }}>
          <div><b>{grant.scope === "diagnostics" ? "Diagnostics" : "Summary"}</b>, {grant.state}</div>
          <div>{when(grant.startsAt)} to {when(grant.expiresAt)}</div>
          <div>{grant.reason}</div>
          {grant.state === "open" ? <button style={button} type="button" disabled={sending} onClick={() => void end(grant.id)}>End this permission now</button> : null}
        </div>
      ))}
    </div>
  );
}
