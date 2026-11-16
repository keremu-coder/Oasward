"use client";

import { useState } from "react";

export function CheckCertificate() {
  const [text, setText] = useState("");
  const [result, setResult] = useState<string | null>(null);
  async function check() {
    setResult(null);
    try {
      const res = await fetch("/api/certificate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json().catch(() => ({}));
      setResult(data.ok ? `${data.company}. ${data.history}. Issued ${data.issued}. The signature matches this server.` : (data.reason ?? "This is not a certificate."));
    } catch {
      setResult("The check did not finish.");
    }
  }
  return (
    <div className="actions">
      <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Paste a certificate" aria-label="Certificate to check" />
      <button type="button" className="primary" onClick={() => void check()}>
        Check this certificate
      </button>
      {result ? <p className="notice">{result}</p> : null}
    </div>
  );
}
