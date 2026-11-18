"use client";
import { useState } from "react";

// Owner tools. Each button calls an owner-only route with fetch, which sends the real origin (a plain form post
// from this site is labelled "null" because of the no-referrer policy, and is refused on purpose).
const TOOLS: { label: string; url: string; method: "GET" | "POST" }[] = [
  { label: "1. Test the database connection", url: "/api/core/health", method: "GET" },
  { label: "2. Compare the live book with the mirror", url: "/api/core/reconcile", method: "GET" },
  { label: "3. Copy the decisions the mirror missed", url: "/api/core/reconcile", method: "POST" },
  { label: "4. Make a support report (no customer content)", url: "/api/support/report", method: "GET" },
];

export default function Tools() {
  const [shown, setShown] = useState<string>("");
  const [busy, setBusy] = useState<string>("");
  async function run(tool: (typeof TOOLS)[number]) {
    setBusy(tool.label);
    try {
      const response = await fetch(tool.url, { method: tool.method, cache: "no-store" });
      const text = await response.text();
      setShown(`${tool.label}\n${response.status}\n${text}`);
    } catch {
      setShown(`${tool.label}\nThe request did not go through. Check your signal and try again.`);
    } finally {
      setBusy("");
    }
  }
  const button = { display: "block", width: "100%", padding: "14px", margin: "12px 0", fontSize: 16, borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit" } as const;
  return (
    <div>
      {TOOLS.map((tool) => (
        <button key={tool.label} style={button} type="button" disabled={busy !== ""} onClick={() => run(tool)}>
          {busy === tool.label ? "Working..." : tool.label}
        </button>
      ))}
      {shown ? <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 14, marginTop: 16 }}>{shown}</pre> : null}
    </div>
  );
}
