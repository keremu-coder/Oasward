// The owner-approval limit. The database decides who may change it and when a change applies; this file only checks the shape of what is sent.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

export type ApprovalLimit = {
  limitMinor: number; pendingMinor: number | null; pendingFrom: string | null; currency: string;
  history: { kind: string; oldMinor: number; newMinor: number; effectiveAt: string; reason: string; changedAt: string }[];
};

export const MIN_NAIRA = 10_000;
export const MAX_NAIRA = 1_000_000_000;

export async function readApprovalLimit(company: Owner, me: string): Promise<ApprovalLimit> {
  return withTenant(company.tenant, async (db) => {
    const now = await db.query("select * from core.approval_limit($1::uuid,$2::uuid)", [company.tenant, me]);
    const hist = await db.query("select * from core.approval_limit_history($1::uuid,$2::uuid)", [company.tenant, me]);
    const row = now.rows[0];
    return {
      limitMinor: Number(row.limit_minor), pendingMinor: row.pending_minor === null ? null : Number(row.pending_minor),
      pendingFrom: row.pending_from === null ? null : new Date(String(row.pending_from)).toISOString(), currency: String(row.currency),
      history: hist.rows.map((h) => ({ kind: String(h.kind), oldMinor: Number(h.old_minor), newMinor: Number(h.new_minor), effectiveAt: new Date(String(h.effective_at)).toISOString(), reason: String(h.reason), changedAt: new Date(String(h.changed_at)).toISOString() })),
    };
  });
}

export function cleanLimit(input: { naira: unknown; reason: unknown }): { minor: number; reason: string } | { error: string } {
  const naira = typeof input.naira === "number" ? input.naira : typeof input.naira === "string" && /^[0-9]+$/.test(input.naira.trim()) ? Number(input.naira.trim()) : NaN;
  if (!Number.isInteger(naira) || naira < MIN_NAIRA || naira > MAX_NAIRA) return { error: `Write a whole amount in naira between ${MIN_NAIRA.toLocaleString("en-NG")} and ${MAX_NAIRA.toLocaleString("en-NG")}.` };
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 10) return { error: "Write why, in at least 10 characters." };
  return { minor: naira * 100, reason };
}

export async function changeApprovalLimit(company: Owner, me: string, input: { naira: unknown; reason: unknown }): Promise<{ ok: true; kind: string; effectiveAt: string } | { error: string }> {
  const clean = cleanLimit(input);
  if ("error" in clean) return clean;
  try {
    const r = await withTenant(company.tenant, (db) => db.query("select core.set_approval_limit($1::uuid,$2::uuid,$3::bigint,$4,$5) as out", [company.tenant, me, clean.minor, clean.reason, `limit-${Date.now()}`]));
    const out = r.rows[0].out as { kind: string; effective_at: string };
    return { ok: true, kind: out.kind, effectiveAt: new Date(String(out.effective_at)).toISOString() };
  } catch (error) {
    const cause = plainCause(error);
    return { error: cause === "permission_denied" ? "Only the owner can change the approval limit." : cause === "no_change" ? "That is already the limit." : cause === "bad_limit" ? "That amount is outside the allowed range." : "That did not work. Nothing was changed." };
  }
}
