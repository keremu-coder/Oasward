import { createHash } from "crypto";
import type { Audit } from "./ledger";

const START = "mavren";

function body(item: Audit): string {
  return `${item.id}|${item.at}|${item.actor}|${item.text}|${item.tone}`;
}

export function linkOf(prev: string, item: Audit): string {
  return createHash("sha256").update(`${prev}|${body(item)}`).digest("base64url");
}

/** Newest first, same order as the record. Each line is tied to the one before it. */
export function sealTrail(items: Audit[]): Audit[] {
  const out = items.map((item) => ({ ...item }));
  let prev = START;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const link = linkOf(prev, out[i]);
    out[i] = { ...out[i], link };
    prev = link;
  }
  return out;
}

export function trailBroken(items: Audit[]): boolean {
  if (items.length === 0 || items.every((item) => !item.link)) return false;
  let prev = START;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const link = linkOf(prev, items[i]);
    if (items[i].link !== link) return true;
    prev = link;
  }
  return false;
}
