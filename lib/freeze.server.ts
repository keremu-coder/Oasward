// The company-level payment freeze, as the application sees it. The database (migration 070) is the authority: it refuses every release step
// while the freeze is on, and only an owner can change it. This module reads that state for the screens and the bill-book route, and
// changes it when the owner uses the freeze control. The old bill-book flag (`ledger.frozen`) is kept in step with it.
//
// Until migration 070 is applied to a database, the functions do not exist there. That is reported as "not_installed", and the bill-book
// freeze alone applies. It is never reported as frozen or as protected by the database.
import { withTenant } from "./core.server";
import { mirrorOn } from "./shadow.server";
import { coreOwner } from "./support.server";

export type FreezeRead =
  | { state: "on" | "off" }
  | { state: "not_used" }       // the core database is not in use for this company: only the bill-book freeze exists
  | { state: "not_installed" }  // the core database is in use but migration 070 is not applied: only the bill-book freeze exists
  | { state: "unreadable" };    // the core database could not be asked: the caller must not allow a release

const missing = (error: unknown) => (error as { code?: unknown } | null)?.code === "42883";

export async function readFreeze(key: string, name: string): Promise<FreezeRead> {
  if (!mirrorOn()) return { state: "not_used" };
  try {
    const who = await coreOwner(key, name);
    const frozen = await withTenant(who.tenant, async (db) => {
      const out = await db.query("select core.payment_freeze_state($1) as s", [who.tenant]);
      return Boolean((out.rows[0].s as { frozen?: unknown }).frozen);
    });
    return { state: frozen ? "on" : "off" };
  } catch (error) {
    return missing(error) ? { state: "not_installed" } : { state: "unreadable" };
  }
}

/** Switches the database freeze. Only an active owner identity can; the database refuses anyone else. */
export async function writeFreeze(key: string, name: string, on: boolean, reason: string): Promise<{ ok: true; state: "on" | "off" | "not_used" | "not_installed" } | { error: string }> {
  if (!mirrorOn()) return { ok: true, state: "not_used" };
  try {
    const who = await coreOwner(key, name);
    await withTenant(who.tenant, async (db) => {
      await db.query("select core.set_payment_freeze($1,$2,$3,$4,$5)", [who.tenant, who.owner, on, reason, null]);
    });
    return { ok: true, state: on ? "on" : "off" };
  } catch (error) {
    if (missing(error)) return { ok: true, state: "not_installed" };
    return { error: "The payment freeze could not be saved in the company records, so nothing was changed." };
  }
}
