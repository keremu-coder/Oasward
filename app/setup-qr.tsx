"use client";

import { useMemo } from "react";
import { otpauthUri, qrModules } from "@/lib/qr";

// The picture is drawn here in the browser from the key already on this screen. The key is not sent anywhere to make it.
export function SetupQr({ secret, account }: { secret: string; account: string }) {
  const rows = useMemo(() => {
    try {
      return qrModules(otpauthUri(secret, account));
    } catch {
      return null;
    }
  }, [secret, account]);
  if (!rows) return null;
  const size = rows.length;
  const quiet = 4;
  const total = size + quiet * 2;
  let path = "";
  rows.forEach((row, r) => {
    let c = 0;
    while (c < size) {
      if (!row[c]) { c++; continue; }
      let end = c;
      while (end < size && row[end]) end++;
      path += `M${c + quiet} ${r + quiet}h${end - c}v1h-${end - c}z`;
      c = end;
    }
  });
  return (
    <figure className="setup-qr">
      <svg viewBox={`0 0 ${total} ${total}`} role="img" aria-label="Scan this picture with your authenticator app" shapeRendering="crispEdges">
        <rect width={total} height={total} fill="#fff" />
        <path d={path} fill="#000" />
      </svg>
      <figcaption>Scan this with the authenticator app, or use the key below.</figcaption>
    </figure>
  );
}
