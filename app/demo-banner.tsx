"use client";

import { useEffect, useState } from "react";

/** Says so on every screen when this company is a demonstration. The database refuses to release, send, confirm or reconcile any payment there. */
export default function DemoBanner() {
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    void fetch("/api/core/me", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((me) => setDemo(me?.demo === true))
      .catch(() => setDemo(false));
  }, []);
  if (!demo) return null;
  return (
    <p className="demo-banner" role="status">
      Demonstration environment. Every bank step is simulated and no real money moves.
    </p>
  );
}
