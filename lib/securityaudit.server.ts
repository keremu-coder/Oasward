// Durable records of refused security attempts (migration 071). Call these AFTER the refused operation has failed and its transaction has
// ended, so the record is written in its own transaction and cannot be undone by the refusal. The identity must be one the server
// established from the signed-in session. Never pass a name or role that a client sent, and never pass a secret: the database only accepts
// a short reason code, and drops anything else.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";

export type AttemptAction =
  | "hold.release_refused" | "hold.override_refused" | "payment.release_refused" | "payment.freeze_refused"
  | "recovery.refused" | "owner_control.change_refused" | "permission.refused";

/** Error codes that mean "this was refused on purpose" and so are worth a security record. */
const REFUSALS = new Set(["owner_authority_required", "permission_denied", "payment_frozen", "fresh_authentication_required", "separation_of_duties"]);
export const isSecurityRefusal = (error: unknown) => REFUSALS.has(plainCause(error));
export const reasonCode = (error: unknown) => { const code = plainCause(error); return /^[a-z_]{3,60}$/.test(code) ? code : "refused"; };

export type Attempt = {
  tenant: string;
  /** An identity id the server got from the session. Left out when it is not reliably known. */
  actor?: string | null;
  /** The sealed-session seat label, such as "finance". Context only. */
  seat?: string | null;
  action: AttemptAction;
  subjectType: string;
  subjectRef: string;
  reason: string;
  outcome?: "refused" | "locked";
};

/** Never throws: a refusal must reach the person even when the record could not be written. Returns whether a new record was written. */
export async function recordRefusal(a: Attempt): Promise<boolean> {
  try {
    return await withTenant(a.tenant, async (db) => {
      const out = await db.query("select core.record_security_attempt($1,$2,$3,$4,$5,$6,$7,$8) as written", [
        a.tenant, a.actor ?? null, a.seat ?? null, a.action, a.subjectType, a.subjectRef, a.outcome ?? "refused", a.reason,
      ]);
      return out.rows[0].written === true;
    });
  } catch (error) {
    // 42883: migration 071 is not applied in this database. Anything else is a real failure worth seeing in the server log.
    if ((error as { code?: unknown } | null)?.code !== "42883") console.error(JSON.stringify({ event: "security_audit_failed", code: plainCause(error) }));
    return false;
  }
}
