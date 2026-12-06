import { createHash } from "node:crypto";
import { isIP } from "node:net";

// A flood guard that runs BEFORE a request takes the shared record lease. Every serialized route used to take the lease first and
// check who was calling afterwards, so one stranger sending a few requests a second could keep everyone else waiting.
// The count is kept per server instance, so it limits one source on one instance. It is a first fence, not the only one:
// the host's firewall rate limit is the fence that spans instances.

/** The address the hosting proxy wrote (x-real-ip, else the last x-forwarded-for entry). Anything earlier in the header is the caller's own claim. */
export function sourceOf(request: Request): string {
  const real = request.headers.get("x-real-ip")?.trim() ?? "";
  const listed = (request.headers.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  const last = listed.length > 0 ? listed[listed.length - 1] : "";
  const raw = isIP(real) ? real : isIP(last) ? last : "unknown";
  return createHash("sha256").update(raw).digest("hex").slice(0, 12);
}

const WINDOW_MS = 60_000;
const PER_MINUTE_SIGNED_IN = 600;
const PER_MINUTE_STRANGER = 30;
const MAX_SOURCES = 5_000;

type Count = { from: number; n: number };
const seen = new Map<string, Count>();

// Registered by the sign-in code (which owns the signing key). Until then, and for any cookie that does not verify, the caller is a stranger.
let seatVerifier: (request: Request) => boolean = () => false;
export function setSeatVerifier(check: (request: Request) => boolean): void {
  seatVerifier = check;
}

function hasSeatCookie(request: Request): boolean {
  try { return seatVerifier(request); } catch { return false; }
}

/** Null to go ahead, or the 429 to send without touching the record. */
export function floodGuard(request: Request, now = Date.now()): Response | null {
  const stranger = !hasSeatCookie(request);
  const key = `${stranger ? "s" : "m"}:${sourceOf(request)}`;
  const limit = stranger ? PER_MINUTE_STRANGER : PER_MINUTE_SIGNED_IN;
  let entry = seen.get(key);
  if (!entry || now - entry.from >= WINDOW_MS) {
    if (seen.size >= MAX_SOURCES) for (const [name, item] of seen) if (now - item.from >= WINDOW_MS) seen.delete(name);
    if (seen.size >= MAX_SOURCES) seen.clear();
    entry = { from: now, n: 0 };
    seen.set(key, entry);
  }
  entry.n += 1;
  if (entry.n <= limit) return null;
  const wait = Math.max(1, Math.ceil((entry.from + WINDOW_MS - now) / 1000));
  return Response.json({ error: "Too many tries from this place. Wait a minute." }, { status: 429, headers: { "retry-after": String(wait), "cache-control": "no-store" } });
}

export function resetFlood(): void {
  seen.clear();
}
