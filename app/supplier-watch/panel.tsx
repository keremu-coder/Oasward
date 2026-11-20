"use client";
import { useEffect, useState } from "react";

type Flag = { supplier: string; supplierName: string; flag: string; title: string; detail: string };

export default function Panel() {
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    (async () => {
      try {
        const response = await fetch("/api/core/watch", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) { setNotice(data.error ?? "That did not open."); setFlags([]); return; }
        setFlags(data.flags);
      } catch {
        setNotice("The signal is slow. Try again.");
        setFlags([]);
      }
    })();
  }, []);
  if (flags === null) return <p>Loading...</p>;
  const names = [...new Set(flags.map((f) => f.supplierName))];
  return (
    <div>
      {notice ? <p role="status"><b>{notice}</b></p> : null}
      {!notice && flags.length === 0 ? <p>Nothing to look at right now.</p> : null}
      {names.map((name) => (
        <div key={name} style={{ border: "1px solid currentColor", borderRadius: 8, padding: 12, margin: "12px 0" }}>
          <b>{name}</b>
          {flags.filter((f) => f.supplierName === name).map((f, i) => (
            <div key={i} style={{ marginTop: 8 }}><b>{f.title}.</b> {f.detail}.</div>
          ))}
        </div>
      ))}
    </div>
  );
}
