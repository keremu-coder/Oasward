"use client";
import { useEffect, useState } from "react";

type Rule = { rule: string; opened: number; openNow: number; openOver14Days: number; confirmed: number; explained: number; noAction: number; shareConfirmed: number | null; medianDaysToClose: number | null; note: string };

export default function Panel() {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    (async () => {
      try {
        const response = await fetch("/api/core/quality", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) { setNotice(data.error ?? "That did not open."); setRules([]); return; }
        setRules(data.rules);
      } catch {
        setNotice("The signal is slow. Try again.");
        setRules([]);
      }
    })();
  }, []);
  if (rules === null) return <p>Loading...</p>;
  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      {!notice && rules.length === 0 ? <p>No cases have been opened yet, so there is nothing to measure.</p> : null}
      {rules.map((r) => (
        <div key={r.rule} style={{ border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" }}>
          <b>{r.rule.replace(/_/g, " ")}</b>
          <div>{r.opened} opened. Confirmed {r.confirmed}, explained {r.explained}, no action {r.noAction}. Still open {r.openNow}{r.openOver14Days ? ` (${r.openOver14Days} for 14 days or more)` : ""}.</div>
          <div>{r.shareConfirmed === null ? "Share confirmed: not shown yet." : `Share confirmed: ${Math.round(r.shareConfirmed * 100)} percent of closed cases.`}{r.medianDaysToClose === null ? "" : ` Usually closed in ${r.medianDaysToClose} days.`}</div>
          <div style={{ opacity: 0.8 }}>{r.note}.</div>
        </div>
      ))}
    </div>
  );
}
