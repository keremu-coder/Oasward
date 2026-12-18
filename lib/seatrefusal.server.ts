// A refused owner-only action from a signed-in seat, written to the company's permanent security record (migration 072).
// The seat comes from the sealed session, never from the request. Nothing the client sent is recorded. Never throws.
import { readCompany, readGroup, scopeOf } from "./door.server";
import { coreEnabled } from "./core.server";
import { coreOwner } from "./support.server";
import { recordRefusal } from "./securityaudit.server";

export async function recordSeatRefusal(person: { id: string; company: string }, subjectRef: "sample_restore" | "bank_link" | "alert_settings" | "company_settings", action: "owner_control.change_refused" | "permission.refused" = "owner_control.change_refused"): Promise<void> {
  try {
    if (!coreEnabled()) return;
    const scope = scopeOf(person);
    const group = await readGroup();
    const key = scope ?? group.openBy[person.id] ?? group.open ?? "home";
    const book = await readCompany(person.id, scope);
    const who = await coreOwner(key, book.name);
    await recordRefusal({ tenant: who.tenant, seat: person.id, action, subjectType: "owner_control", subjectRef, reason: "owner_authority_required" });
  } catch {
    // The refusal itself already reached the person. A record that could not be written is reported by recordRefusal's own log.
  }
}

/** A refused owner-recovery step. There is no signed-in seat to name, so no actor is recorded. Never throws. */
export async function recordRecoveryRefusal(reason: string): Promise<void> {
  try {
    if (!coreEnabled()) return;
    const book = await readCompany("owner", undefined);
    const who = await coreOwner("home", book.name);
    await recordRefusal({ tenant: who.tenant, action: "recovery.refused", subjectType: "owner_recovery", subjectRef: "owner", reason: /^[a-z_]{3,60}$/.test(reason) ? reason : "refused" });
  } catch {
    // The refusal already reached the person and the sealed audit line is written separately.
  }
}
