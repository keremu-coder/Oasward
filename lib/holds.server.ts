// The owner's view of held payments in `core`, and the owner's decision on each. The database decides whether the decision is allowed
// (owner authority, fresh authentication, required evidence). This module checks the input, uses the restricted logins, and says why in plain words.
import { recordStepUp, withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import { isSecurityRefusal, reasonCode, recordRefusal } from "./securityaudit.server";
import type { Owner } from "./support.server";

export type HeldPayment = {
  id: string; payment: string; amountMinor: number; currency: string; reason: string; state: string; createdAt: string;
  supplier: string | null; missingEvidence: string[]; releaseAfter: string | null;
};

const WORDS: Record<string, string> = {
  owner_authority_required: "Only the owner can decide this.",
  fresh_authentication_required: "Type the six numbers again, then try once more.",
  policy_conditions_unmet: "Accepted independent evidence is still missing for this payment, so it cannot be released yet.",
  hold_not_open: "This payment was already decided.",
  hold_not_found: "That payment was not found.",
  reason_required: "Write why, in at least 10 characters.",
  idempotency_key_reused: "That was already sent. Refresh the page.",
  bad_decision: "Choose release, reject, finish or cancel.",
  cooling_off: "This release is in its cooling-off period. It cannot be completed yet.",
  second_owner_required: "A different owner must complete this release.",
  hold_not_pending: "This payment is not waiting for a release to be completed.",
  payment_frozen: "Payments are frozen. A held payment cannot be released until you lift the payment freeze. You can still reject it.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type DecisionInput = { hold: unknown; decision: unknown; reason: unknown; key: unknown };

export function cleanDecision(input: DecisionInput): { hold: string; decision: "release" | "reject" | "finish" | "cancel"; reason: string; key: string } | { error: string } {
  const hold = String(input.hold ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hold)) return { error: WORDS.hold_not_found };
  if (input.decision !== "release" && input.decision !== "reject" && input.decision !== "finish" && input.decision !== "cancel") return { error: WORDS.bad_decision };
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 10 || reason.length > 300) return { error: WORDS.reason_required };
  const key = String(input.key ?? "");
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) return { error: "Reload the page and try again." };
  return { hold, decision: input.decision, reason, key };
}

export async function listHeldPayments(who: Owner): Promise<HeldPayment[]> {
  return withTenant(who.tenant, async (db) => {
    const out = await db.query(
      `select h.id, h.subject_ref, h.amount_minor, h.currency, h.reason, h.state, h.created_at, h.release_after, s.name as supplier,
              coalesce((select array_agg(t) from unnest(h.required_evidence_types) as t
                        where not exists (select 1 from core.evidence_objects e where e.tenant_id = h.tenant_id and e.subject_type = h.subject_type
                                          and e.subject_ref = h.subject_ref and e.evidence_type = t and e.state = 'ACCEPTED')), '{}') as missing
         from core.critical_holds h
         left join core.payments p on p.id::text = h.subject_ref and p.tenant_id = h.tenant_id
         left join core.suppliers s on s.id = p.supplier_id and s.tenant_id = h.tenant_id
        where h.subject_type = 'payment' and h.state in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED', 'RELEASE_PENDING')
        order by h.created_at`,
      [],
    );
    return out.rows.map((row) => ({
      id: String(row.id), payment: String(row.subject_ref), amountMinor: Number(row.amount_minor), currency: String(row.currency), reason: String(row.reason),
      state: String(row.state), createdAt: new Date(String(row.created_at)).toISOString(), supplier: row.supplier ? String(row.supplier) : null,
      missingEvidence: Array.isArray(row.missing) ? row.missing.map(String) : [],
      releaseAfter: row.release_after ? new Date(String(row.release_after)).toISOString() : null,
    }));
  });
}

/** Call only after the owner typed fresh six numbers and they were accepted. */
export async function decideHeldPayment(who: Owner, input: DecisionInput): Promise<{ ok: true; state: string } | { error: string }> {
  const clean = cleanDecision(input);
  if ("error" in clean) return clean;
  try {
    const step = clean.decision === "cancel" ? null : await recordStepUp(who.tenant, who.owner, "totp");
    const state = await withTenant(who.tenant, async (db) => {
      const out = clean.decision === "finish"
        ? await db.query("select core.finish_release($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7) as result", [who.tenant, clean.hold, who.owner, clean.reason, step, clean.key, "held-screen"])
        : clean.decision === "cancel"
          ? await db.query("select core.cancel_release($1::uuid,$2::uuid,$3::uuid,$4,$5) as result", [who.tenant, clean.hold, who.owner, clean.reason, "held-screen"])
          : await db.query("select core.release_hold($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid,$7,$8::boolean,$9) as result",
              [who.tenant, clean.hold, who.owner, clean.decision, clean.reason, step, clean.key, false, "held-screen"]);
      return String((out.rows[0].result as { state?: string }).state ?? "");
    });
    return { ok: true, state };
  } catch (error) {
    // The refused operation has rolled back, so the record is written now, in its own transaction.
    if (isSecurityRefusal(error)) {
      await recordRefusal({ tenant: who.tenant, actor: who.owner, action: "hold.release_refused", subjectType: "hold", subjectRef: clean.hold, reason: reasonCode(error) });
    }
    return { error: sayWhy(error) };
  }
}
