// Durable records of refused security attempts (migration 072). Call these AFTER the refused operation has failed and its transaction has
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

/**
 * What happened to the records written by this running server since it started. This is observable evidence of loss, not a guarantee of
 * completeness: a crash, a restart or a database outage can lose an event that this counter never saw.
 *  - written: a new row was stored (migration 072 present, database reachable).
 *  - duplicate: the same event in the same minute was already stored.
 *  - notInstalled: the database does not have migration 072, so nothing is recorded there.
 *  - lost: the database was in use and the write failed. The refusal itself still reached the person.
 */
export const recordHealth = { written: 0, duplicate: 0, notInstalled: 0, lost: 0, lastLost: "" };

/**
 * Never throws and never changes a refusal: a refusal reaches the person whether or not the record could be written. Returns whether a new
 * record was written. A failed write is counted, logged as one line with no personal data, and (where a legacy audit line can be written)
 * is the caller's cue to leave that line too: see `recordRefusalOrNote`.
 */
export async function recordRefusal(a: Attempt): Promise<boolean> {
  try {
    const wrote = await withTenant(a.tenant, async (db) => {
      const out = await db.query("select core.record_security_attempt($1,$2,$3,$4,$5,$6,$7,$8) as written", [
        a.tenant, a.actor ?? null, a.seat ?? null, a.action, a.subjectType, a.subjectRef, a.outcome ?? "refused", a.reason,
      ]);
      return out.rows[0].written === true;
    });
    if (wrote) recordHealth.written += 1; else recordHealth.duplicate += 1;
    return wrote;
  } catch (error) {
    // 42883: migration 072 is not applied in this database. Anything else is a real failure worth seeing in the server log.
    if ((error as { code?: unknown } | null)?.code === "42883") { recordHealth.notInstalled += 1; return false; }
    recordHealth.lost += 1;
    recordHealth.lastLost = new Date().toISOString();
    console.error(JSON.stringify({ event: "security_audit_failed", action: a.action, code: plainCause(error) }));
    return false;
  }
}

/**
 * For a money step that was refused on purpose (frozen, no permission, same person twice). Call it from the catch block, after the failed
 * transaction has ended. `actor` must be the identity id the server took from the signed-in session. It does nothing for any other failure, never throws and
 * never changes what the person is told.
 */
export async function recordIfRefused(tenant: string, actor: string | null, subject: { type: string; ref: string }, error: unknown): Promise<void> {
  if (!isSecurityRefusal(error)) return;
  const reason = reasonCode(error);
  await recordRefusal({ tenant, actor, action: reason === "payment_frozen" ? "payment.release_refused" : "permission.refused", subjectType: subject.type, subjectRef: subject.ref, reason });
}
