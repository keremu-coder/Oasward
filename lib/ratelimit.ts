import { createHash } from "node:crypto";
import { sourceOf } from "./flood";

// A request limit that is counted in the shared database, so it holds across every server instance.
// The per-instance guard in flood.ts stays as the first fence and as the fallback when the shared count cannot be reached.
// The count never decides who a person is. It only counts requests, per route group, per source the host's proxy reported.

const WINDOW_SECONDS = 60;
const LIMIT_PER_WINDOW = 30;

/** The sign-in family. Each group is counted on its own, so a burst on one does not use up another. */
const GROUPS: Array<[RegExp, string]> = [
  [/^\/api\/enter\/face\/?$/, "face"],
  [/^\/api\/enter\/factor\/?$/, "factor"],
  [/^\/api\/enter\/recover(y)?\/?$/, "recover"],
  [/^\/api\/enter\/claim\/?$/, "claim"],
  [/^\/api\/enter\/(seat|people|away)\/?$/, "seat"],
  [/^\/api\/enter\/?$/, "enter"],
  [/^\/api\/register\/?$/, "register"],
  [/^\/api\/registry\/?$/, "registry"],
  [/^\/api\/adopt\/?$/, "adopt"],
  [/^\/api\/support\/access\/?$/, "support-access"],
];

/** The group a request is counted in, or null when it is not a sign-in write. Reads (GET) are never counted here. */
export function groupOf(request: Request): string | null {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return null;
  let pathname: string;
  try { pathname = new URL(request.url).pathname; } catch { return null; }
  for (const [pattern, name] of GROUPS) if (pattern.test(pathname)) return name;
  return null;
}

export type Counter = (key: string, windowSeconds: number) => Promise<number>;

let warnedAt = 0;

/** Null to go ahead, or the 429 to send. When the shared count cannot be reached the request is not refused for that reason alone:
 *  the per-instance guard has already run, and a database that is down fails the request later on its own. */
export async function sharedGuard(request: Request, count: Counter | undefined, now = Date.now()): Promise<Response | null> {
  const group = groupOf(request);
  if (!group || !count) return null;
  const key = createHash("sha256").update(`rate:${group}:${sourceOf(request)}`).digest("hex").slice(0, 40);
  let n: number;
  try {
    n = await count(key, WINDOW_SECONDS);
  } catch {
    if (now - warnedAt > 60_000) {
      warnedAt = now;
      console.warn(JSON.stringify({ event: "shared_rate_unavailable", group }));
    }
    return null;
  }
  if (!Number.isFinite(n) || n <= LIMIT_PER_WINDOW) return null;
  return Response.json(
    { error: "Too many tries from this place. Wait a minute." },
    { status: 429, headers: { "retry-after": String(WINDOW_SECONDS), "cache-control": "no-store" } },
  );
}
