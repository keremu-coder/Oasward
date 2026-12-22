"use client";
import { useCallback, useEffect, useState } from "react";
import Go from "../go";

type Waiting = { kind: string; label: string; href: string; count: number; oldestDays: number };
type Project = { code: string; name: string; budgetMinor: number; spentMinor: number; heldBackMinor: number; usedPct: number };
type RedItem = { domain: string; detail: string; amountMinor: number; who: string; at: string; href: string };
type Data = { asOf: string; outTodayMinor: number; outTodayCount: number; foreignOutToday: number; approvedNotSentMinor: number; approvedNotSentCount: number; waiting: Waiting[]; red: RedItem[]; findings: { high: number; medium: number; low: number } | null; projects: Project[] };

const naira = (minor: number) => `₦${(minor / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
const card = { border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" } as const;
const link = { display: "block", padding: "12px 0", color: "inherit", textDecoration: "none", borderTop: "1px solid currentColor" } as const;

export default function Panel() {
  const [data, setData] = useState<Data | null>(null);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/morning", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) { setNotice(body.error ?? "That did not open."); return; }
      setData({ ...body, red: Array.isArray(body.red) ? body.red : [] });
    } catch {
      setNotice("The signal is slow. Try again.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (notice) return <p role="status"><b>{notice}</b></p>;
  if (!data) return <p>Loading...</p>;
  const total = data.waiting.reduce((sum, w) => sum + w.count, 0);
  const redAtRisk = data.red.reduce((sum, r) => sum + (r.amountMinor > 0 ? r.amountMinor : 0), 0);

  return (
    <div>
      <div style={card}>
        <b>Money out today</b>
        <div style={{ fontSize: 28 }}>{naira(data.outTodayMinor)}</div>
        <div>{data.outTodayCount} naira payment{data.outTodayCount === 1 ? "" : "s"} sent{data.foreignOutToday > 0 ? `, and ${data.foreignOutToday} in another currency (not added in)` : ""}.</div>
        {data.approvedNotSentCount > 0 ? <div>{naira(data.approvedNotSentMinor)} is approved and not yet sent ({data.approvedNotSentCount}).</div> : null}
      </div>

      <div style={card}>
        <b>Red</b>
        {data.red.length === 0 ? <div>Nothing is red.</div> : (
          <>
            {redAtRisk > 0 ? <div style={{ marginBottom: 8 }}>{naira(redAtRisk)} at risk across the list below.</div> : null}
            {data.red.map((r, i) => (
              <Go key={`${r.domain}-${r.at}-${i}`} href={r.href} style={link}>
                <b>{r.domain === "payment" ? "Payment" : r.domain === "invoice" ? "Invoice" : r.domain === "stock" ? "Stock" : r.domain === "diesel" ? "Diesel" : r.domain}</b>
                {r.amountMinor > 0 ? <> · {naira(r.amountMinor)}</> : null}
                <div>{r.detail}</div>
                <div style={{ fontSize: 13 }}>{r.who ? `${r.who}. ` : ""}{r.at ? new Date(r.at).toLocaleString("en-NG", { timeZone: "Africa/Lagos" }) : ""}</div>
              </Go>
            ))}
          </>
        )}
      </div>

      <div style={card}>
        <b>Waiting for a decision</b>
        {total === 0 ? <div>Nothing is waiting on anyone.</div> : data.waiting.map((w) => (
          <Go key={w.kind} href={w.href} style={link}>
            {w.label}: <b>{w.count}</b>{w.oldestDays >= 2 ? `, the oldest ${w.oldestDays} days` : ""}
          </Go>
        ))}
      </div>

      {data.findings ? (
        <Go href="/investigations" style={{ ...card, display: "block", color: "inherit", textDecoration: "none" }}>
          <b>What deserves a second look</b>
          <div>{data.findings.high} serious, {data.findings.medium} to check{data.findings.low > 0 ? `, ${data.findings.low} minor` : ""}.</div>
        </Go>
      ) : null}

      <div style={card}>
        <b>Projects nearest their budget</b>
        {data.projects.length === 0 ? <div>No active projects.</div> : data.projects.map((p) => (
          <div key={p.code} style={{ padding: "8px 0", borderTop: "1px solid currentColor" }}>
            <b>{p.code}</b>, {p.name}: {p.usedPct}% of {naira(p.budgetMinor)}
            <div>{naira(p.spentMinor)} spent{p.heldBackMinor > 0 ? `, ${naira(p.heldBackMinor)} held back for hires` : ""}.{p.usedPct >= 90 ? " Close to the limit." : ""}</div>
          </div>
        ))}
      </div>
      <p style={{ fontSize: 13 }}>As of {new Date(data.asOf).toLocaleString("en-NG", { timeZone: "Africa/Lagos" })}. Read only: nothing here moves money.</p>
      <p><Go href="/procurement">All screens</Go></p>
    </div>
  );
}
