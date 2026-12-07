"use client";
import { useEffect, useState } from "react";

const CATEGORIES: [string, string][] = [["payment", "A payment"], ["supplier", "A supplier"], ["payroll", "Wages or workers"], ["stock", "Stock or goods"], ["owner_or_manager", "A manager or the owner"], ["other", "Something else"]];

export default function Form() {
  const [link, setLink] = useState<{ company: string; secret: string } | null | undefined>(undefined);
  const [category, setCategory] = useState("payment");
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const match = /^#([0-9a-fA-F-]{36})\.([A-Za-z0-9_-]{20,64})$/.exec(window.location.hash);
    setLink(match ? { company: match[1], secret: match[2] } : null);
  }, []);

  async function send() {
    if (!link || sending) return;
    setSending(true);
    setNotice("");
    try {
      const response = await fetch("/api/tip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...link, category, body: text }) });
      const data = await response.json().catch(() => ({}));
      if (response.ok) { setDone(true); setText(""); } else setNotice(data.error ?? "That did not send. Try again.");
    } catch {
      setNotice("The signal is slow. Nothing was sent. Try again.");
    } finally {
      setSending(false);
    }
  }

  if (link === undefined) return <p>Loading...</p>;
  if (link === null) return <p role="alert">This link is not complete. Open the whole link you were given.</p>;
  if (done) return <p role="status">Thank you. Your tip was received. Nobody can see who sent it. You can close this page.</p>;
  return (
    <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <label style={{ display: "block", margin: "8px 0" }}>What is it about?
        <select value={category} onChange={(event) => setCategory(event.target.value)} style={{ display: "block", width: "100%" }}>
          {CATEGORIES.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <label style={{ display: "block", margin: "8px 0" }}>What did you see? Say what, where and roughly when.
        <textarea value={text} onChange={(event) => setText(event.target.value)} rows={7} maxLength={3000} style={{ display: "block", width: "100%" }} />
      </label>
      {notice ? <p role="alert">{notice}</p> : null}
      <button type="submit" className="primary" disabled={sending || text.trim().length < 10}>Send the tip</button>
    </form>
  );
}
