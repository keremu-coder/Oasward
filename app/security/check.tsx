"use client";

import { useState } from "react";

export function CheckCertificate() {
  const [text, setText] = useState("");
  const [result, setResult] = useState<string | null>(null);
  async function issue() {
    setResult(null);
    try {
      const res = await fetch("/api/certificate");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setResult(data.error ?? "The certificate was not signed.");
        return;
      }
      setText(data.text ?? "");
      setResult("Signed. A changed line will not pass the check below.");
    } catch {
      setResult("The certificate was not signed.");
    }
  }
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
      <button type="button" className="primary" onClick={() => void issue()}>
        Issue the certificate
      </button>
      <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="The certificate appears here. Paste one to check it." aria-label="Security certificate" />
      <button type="button" onClick={() => void check()} disabled={text.length < 40}>
        Check this certificate
      </button>
      {result ? <p className="notice">{result}</p> : null}
    </div>
  );
}
