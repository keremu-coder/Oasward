// The bank tells Oasward that a transfer settled. This file decides what to do with the call; the database records it once and applies it once.
// Nothing here means a bank is connected. It is a tested door that stays shut until a provider agreement gives it a secret and a provider name.
import { createHash } from "node:crypto";
import { callbackValid } from "./rail";

export type Env = Record<string, string | undefined>;
export type Recorded = { id?: string; outcome: string; duplicate?: boolean; tenant?: string; payment?: string; status?: string };
export type Deps = {
  record(a: { provider: string; eventId: string; bodyHash: string; reference: string; status: string; amountMinor: number | null }): Promise<Recorded>;
  apply(tenant: string, callback: string, account: string): Promise<string>;
};

export const MAX_BODY = 16 * 1024;
const STATUSES = ["completed", "failed", "reversed", "pending"];
const reply = (status: number, code: string) => Response.json({ received: status < 300, code }, { status, headers: { "cache-control": "no-store" } });

/** Order matters: size, configuration, signature and age, provider identity, shape. Nothing reaches the database before the signature is good. */
export async function handleBankCallback(request: Request, env: Env, deps: Deps, now = Date.now()): Promise<Response> {
  const secret = env.OASWARD_BANK_CALLBACK_SECRET ?? "";
  const provider = (env.OASWARD_BANK_PROVIDER ?? "").trim().toLowerCase();
  if (!secret || secret.length < 24 || !/^[a-z0-9_-]{2,40}$/.test(provider)) return reply(503, "not_configured");
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) return reply(413, "too_large");
  const raw = await request.text().catch(() => null);
  if (raw === null || raw.length > MAX_BODY) return reply(413, "too_large");
  if (!callbackValid(secret, raw, request.headers.get("x-oasward-signature") ?? "", request.headers.get("x-oasward-timestamp") ?? "", now)) return reply(401, "bad_signature");

  let body: Record<string, unknown>;
  try { const parsed = JSON.parse(raw); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape"); body = parsed as Record<string, unknown>; } catch { return reply(400, "bad_body"); }
  if (String(body.provider ?? "").trim().toLowerCase() !== provider) return reply(403, "wrong_provider");
  const eventId = String(body.event_id ?? "");
  const reference = String(body.reference ?? "").trim();
  const status = String(body.status ?? "");
  const account = String(body.account_number ?? "");
  const amount = body.amount_minor === undefined || body.amount_minor === null ? null : Number(body.amount_minor);
  if (!/^[A-Za-z0-9_.:-]{6,100}$/.test(eventId) || reference.length < 6 || reference.length > 100 || !STATUSES.includes(status)) return reply(400, "bad_body");
  if (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0)) return reply(400, "bad_body");
  if (status === "completed" && (amount === null || !/^[0-9]{10}$/.test(account))) return reply(400, "bad_body");

  try {
    const bodyHash = createHash("sha256").update(raw).digest("hex");
    const got = await deps.record({ provider, eventId, bodyHash, reference, status, amountMinor: amount });
    if (got.outcome === "rejected_conflict" || got.outcome === "ambiguous") return reply(409, got.outcome);
    if (got.outcome === "unmatched") return reply(202, "unmatched");
    if (got.outcome === "matched" && got.id && got.tenant) {
      // A duplicate whose first attempt never finished is applied now; one that finished returns its stored outcome.
      const outcome = await deps.apply(got.tenant, got.id, account);
      return reply(200, got.duplicate ? `duplicate_${outcome}` : outcome);
    }
    return reply(200, got.duplicate ? `duplicate_${got.outcome}` : got.outcome);
  } catch {
    // Safe failure: say nothing about why. The bank will retry the same event id, and nothing has been applied twice.
    return reply(500, "try_again");
  }
}
