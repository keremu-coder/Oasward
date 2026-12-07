"use client";
import { useState } from "react";
import { readBooks } from "@/lib/books";
import { screenStatement, type ScreenReport } from "@/lib/statementscreen";

const naira = (value: number) => `₦${value.toLocaleString("en-NG")}`;

export default function Panel() {
  const [report, setReport] = useState<ScreenReport | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [limit, setLimit] = useState("");

  async function bring(file: File | undefined, limitText: string) {
    if (!file) return;
    setReport(null);
    setError("");
    setName(file.name);
    try {
      const brought = await readBooks(file.name, new Uint8Array(await file.arrayBuffer()));
      if ("error" in brought) { setError(brought.error); return; }
      if (brought.ok.kind !== "bank") { setError("This looks like an order list, not a bank statement."); return; }
      const digits = limitText.replace(/[^0-9]/g, "");
      setReport(screenStatement(brought.ok.bank, { limit: digits ? Number(digits) : undefined }));
    } catch {
      setError("This file could not be read. Save it as csv and try again.");
    }
  }

  return (
    <div>
      <div className="card">
        <label htmlFor="limit">The most one person can approve alone, in naira (optional)</label>
        <input id="limit" inputMode="numeric" placeholder="5,000,000" value={limit} onChange={(event) => setLimit(event.target.value)} />
        <p style={{ fontSize: 13 }}>With it, the screen also looks for payments split to stay under the limit.</p>
        <label htmlFor="file" className="primary" style={{ display: "inline-block", marginTop: 8 }}>Choose a statement</label>
        <input
          id="file"
          type="file"
          accept=".csv,.txt,.xlsx,.ofx,.qbo,.qfx,.iif"
          aria-label="Bank statement file"
          style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void bring(file, limit);
          }}
        />
      </div>
      {error ? <p role="alert" className="note">{error}</p> : null}
      {report ? (
        <div>
          <h2 style={{ fontSize: 18 }}>{name}</h2>
          <p>
            {report.lines} lines from {report.from} to {report.to}. {naira(report.outNaira)} went out in {report.outLines} payments.
            {report.skippedOtherCurrency ? ` ${report.skippedOtherCurrency} lines in another currency were left out.` : ""}
          </p>
          {report.findings.length === 0 ? (
            <p>Nothing on this statement matched the screen. That does not clear it. It means these simple rules found nothing.</p>
          ) : (
            <p><b>{naira(report.worthALookNaira)}</b> across {report.worthALookLines} payments is worth a look.</p>
          )}
          {report.findings.map((finding, index) => (
            <div className="card" key={`${finding.kind}-${index}`}>
              <b>{finding.title}</b>
              <p>{finding.detail}</p>
            </div>
          ))}
          <p style={{ fontSize: 13 }}>Each item is a reason to look, not proof of theft. Real repeat orders, large suppliers and weekend transfers look the same. The screen has not been measured against real fraud, so it can miss things.</p>
          <button type="button" className="primary" onClick={() => window.print()}>Print or save as PDF</button>
        </div>
      ) : null}
    </div>
  );
}
