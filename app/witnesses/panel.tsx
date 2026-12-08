"use client";
import { useCallback, useEffect, useState } from "react";

type Link = { id: string; label: string; createdAt: string; lastSeenAt: string | null; endedAt: string | null };

export default function Panel() {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [fresh, setFresh] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/core/witness", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error ?? "That did not open."); setLinks([]); return; }
      setLinks(data.links);
    } catch {
      setNotice("The signal is slow. Try again.");
      setLinks([]);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function send(method: "POST" | "PUT", body: Record<string, unknown>, after: (data: { path?: string }) => void) {
    if (busy) return;
    setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/core/witness", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) setNotice(data.error ?? "That did not work. Nothing was changed.");
      else { after(data); await load(); }
    } catch {
      setNotice("The signal is slow. Nothing was changed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (links === null) return <p>Loading...</p>;
  return (
    <div>
      <div className="card">
        <label htmlFor="who">Who is the witness? Name and role, for example &quot;Mr Adeyemi, external accountant&quot;</label>
        <input id="who" value={label} maxLength={80} onChange={(event) => setLabel(event.target.value)} />
        <button type="button" className="primary" disabled={busy || label.trim().length < 3} onClick={() => void send("POST", { label }, (data) => { setFresh(data.path ?? ""); setLabel(""); })}>Make a witness link</button>
        {fresh ? <p style={{ wordBreak: "break-all" }}>Send this to the witness now. It is shown once: <b>{window.location.origin}{fresh}</b></p> : null}
      </div>
      {notice ? <p role="alert" className="note">{notice}</p> : null}
      {links.length === 0 ? <p>No witness named yet.</p> : null}
      {links.map((link) => (
        <div className="card" key={link.id}>
          <b>{link.label}</b>
          <p style={{ fontSize: 14 }}>
            {link.endedAt ? `Ended ${link.endedAt.slice(0, 10)}` : link.lastSeenAt ? `Last looked ${link.lastSeenAt.slice(0, 10)}` : "Has not looked yet"}
          </p>
          {link.endedAt ? null : <button type="button" disabled={busy} onClick={() => { if (window.confirm("End this link? The witness will be told when they open it.")) void send("PUT", { id: link.id }, () => undefined); }}>End this link</button>}
        </div>
      ))}
    </div>
  );
}
