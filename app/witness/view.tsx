"use client";
import { useEffect, useState } from "react";

type Event = { seq: number; on: string; what: string; by: string; oldMinor: string | null; newMinor: string | null };
type Data = { status: "open"; company: string; label: string; events: Event[]; headSeq: number; headHash: string } | { status: "ended"; company: string; label: string; endedOn: string };

const naira = (minor: string | null) => (minor === null || !/^\d+$/.test(minor) ? "" : `₦${(Number(minor) / 100).toLocaleString("en-NG")}`);

export default function View() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const match = /^#([0-9a-fA-F-]{36})\.([A-Za-z0-9_-]{20,64})$/.exec(window.location.hash);
    if (!match) { setError("This link is not complete. Open the whole link you were given."); setLoading(false); return; }
    fetch("/api/witness", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ company: match[1], secret: match[2] }) })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (response.ok) setData(body); else setError(body.error ?? "This link is not valid.");
      })
      .catch(() => setError("The signal is slow. Nothing was shown. Try again."))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p>Loading...</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!data) return null;
  if (data.status === "ended") return <p role="status">The owner of {data.company} ended this witness link on {data.endedOn}. You are no longer shown anything. If you did not expect this, ask the owner why.</p>;
  return (
    <div>
      <p>You are shown as <b>{data.label}</b>, an outside witness for <b>{data.company}</b>. This is every time in the last 90 days that someone changed or stepped around a company control. The owner can see when you last looked.</p>
      <p>What to do: read the list. Anything you do not recognise, ask the owner about. An owner who ended this link would be shown here the next time you open it.</p>
      {data.events.length === 0 ? <p>Nothing in the last 90 days.</p> : null}
      {data.events.map((event) => (
        <div className="card" key={event.seq}>
          <b>{event.what}</b>
          <p style={{ fontSize: 14 }}>{event.on} · by {event.by}{event.oldMinor !== null || event.newMinor !== null ? ` · ${naira(event.oldMinor) || "none"} to ${naira(event.newMinor) || "none"}` : ""}</p>
        </div>
      ))}
      <div className="card">
        <b>Keep a note of this</b>
        <p style={{ fontSize: 13, wordBreak: "break-all" }}>Record {data.headSeq}, fingerprint {data.headHash}</p>
        <p style={{ fontSize: 13 }}>This identifies the company&apos;s whole history up to now. If it ever changes without the history having grown, ask for an explanation. Oasward cannot see more than the owner chooses to show you.</p>
      </div>
    </div>
  );
}
