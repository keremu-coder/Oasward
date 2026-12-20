// The company-level payment freeze, as the application sees it. The database (migration 071) is the authority: it refuses every release step
// while the freeze is on, and only an owner can change it. This module reads that state for the screens and the bill-book route, and
// changes it when the owner uses the freeze control. The old bill-book flag (`ledger.frozen`) is kept in step with it.
//
// Until migration 071 is applied to a database, the functions do not exist there. That is reported as "not_installed", and the bill-book
// freeze alone applies. It is never reported as frozen or as protected by the database.
import { withTenant } from "./core.server";
import { mirrorOn } from "./shadow.server";
import { coreOwner } from "./support.server";

export type FreezeRead =
  | { state: "on" | "off" }
  | { state: "not_used" }       // the core database is not in use for this company: only the bill-book freeze exists
  | { state: "not_installed" }  // the core database is in use but migration 071 is not applied: only the bill-book freeze exists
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

/**
 * Switches the database freeze. Call only after the owner's fresh six numbers were accepted (and claimed, so they cannot be used twice).
 * The database does not take our word for it: it needs a step-up made for exactly this action, no more than two minutes old, that has not
 * been used, and it spends it in the same transaction. The step-up is made through the auth login, the setter is called through the app
 * login, so the app login alone cannot change the freeze. Anything that goes wrong returns an error and changes nothing.
 */
export async function writeFreeze(key: string, name: string, on: boolean, reason: string): Promise<{ ok: true; state: "on" | "off" | "not_used" | "not_installed" } | { error: string }> {
  if (!mirrorOn()) return { ok: true, state: "not_used" };
  try {
    const who = await coreOwner(key, name);
    const step = await withTenant(who.tenant, async (db) => {
      const out = await db.query("select core.record_step_up_for($1::uuid,$2::uuid,$3,$4) as id", [who.tenant, who.owner, "totp", on ? "payment.freeze" : "payment.unfreeze"]);
      return String(out.rows[0].id);
    }, "auth");
    await withTenant(who.tenant, async (db) => {
      await db.query("select core.set_payment_freeze($1::uuid,$2::uuid,$3,$4,$5,$6::uuid)", [who.tenant, who.owner, on, reason, null, step]);
    });
    return { ok: true, state: on ? "on" : "off" };
  } catch (error) {
    // 42883: migration 073 is not applied, so there is no way to change the database freeze. Say so; never pretend it was changed.
    if (missing(error)) return { ok: true, state: "not_installed" };
    return { error: "The payment freeze could not be saved in the company records, so nothing was changed." };
  }
}

/**
 * What the screens and routes may say about the freeze, from the database answer and the old bill-book flag.
 *  - on / off: both agree (or only the bill book exists and says so).
 *  - mismatch: the database and the bill book disagree. It is treated as FROZEN for Oasward-managed releases (fail closed) and shown as a
 *    mismatch. Nothing is silently synchronised: only the owner, with fresh six numbers, resolves it.
 *  - unknown: the database could not be asked. Releases are refused; the screen says "Could not check", never "off".
 */
export type FreezeStatus = {
  status: "on" | "off" | "mismatch" | "unknown";
  frozen: boolean;            // what Oasward enforces right now (true whenever status is on, mismatch or unknown)
  coverage: "database" | "bill_book_only" | "unknown";
  database: "on" | "off" | "not_used" | "not_installed" | "unreadable";
  billBook: boolean;
};

export function freezeStatus(read: FreezeRead, billBookFrozen: boolean | undefined): FreezeStatus {
  const billBook = Boolean(billBookFrozen);
  if (read.state === "unreadable") return { status: "unknown", frozen: true, coverage: "unknown", database: "unreadable", billBook };
  if (read.state === "on" || read.state === "off") {
    const dbOn = read.state === "on";
    if (dbOn !== billBook) return { status: "mismatch", frozen: true, coverage: "database", database: read.state, billBook };
    return { status: dbOn ? "on" : "off", frozen: dbOn, coverage: "database", database: read.state, billBook };
  }
  return { status: billBook ? "on" : "off", frozen: billBook, coverage: "bill_book_only", database: read.state, billBook };
}

/**
 * The freeze as the held-payments screen and route see it: one explicit state, never a true/false that hides "could not check".
 *  ON / OFF         database and bill book agree.
 *  MISMATCH         they disagree. Refused for release.
 *  UNKNOWN          the database could not be asked. Refused for release.
 *  NOT_INSTALLED    the database is in use but migration 071 is not applied. Refused for release.
 *  NOT_USED         the database is not used for this company; only the bill-book flag exists (it decides).
 * `releaseAllowed` is the server's own rule: a release or completion is started only when it is true. The database guard still applies after it.
 */
export type HeldFreezeState = "ON" | "OFF" | "MISMATCH" | "UNKNOWN" | "NOT_INSTALLED" | "NOT_USED";
export type HeldFreeze = { state: HeldFreezeState; releaseAllowed: boolean };

export function heldFreeze(read: FreezeRead, billBookFrozen: boolean | undefined): HeldFreeze {
  const billBook = Boolean(billBookFrozen);
  switch (read.state) {
    case "unreadable": return { state: "UNKNOWN", releaseAllowed: false };
    case "not_installed": return { state: "NOT_INSTALLED", releaseAllowed: false };
    case "not_used": return { state: "NOT_USED", releaseAllowed: !billBook };
    case "on":
    case "off": {
      const dbOn = read.state === "on";
      if (dbOn !== billBook) return { state: "MISMATCH", releaseAllowed: false };
      return { state: dbOn ? "ON" : "OFF", releaseAllowed: !dbOn };
    }
    default: return { state: "UNKNOWN", releaseAllowed: false }; // a state nobody planned for is never treated as "off"
  }
}

export const HELD_FREEZE_WORDS: Record<Exclude<HeldFreezeState, "OFF">, string> = {
  ON: "Payments are frozen. A held payment cannot be released until you lift the payment freeze on Home. You can still reject one.",
  MISMATCH: "The payment freeze is set in one place and not the other, so releases are blocked. Open Home and use the freeze control to freeze or lift everywhere. You can still reject a held payment.",
  UNKNOWN: "The payment freeze could not be checked, so releases are blocked. Try again in a moment. You can still reject a held payment.",
  NOT_INSTALLED: "The database part of the payment freeze is not installed yet, so releases are blocked here. You can still reject a held payment.",
  NOT_USED: "The bill-book payment freeze is on, so releases are blocked. Lift it on Home. (The database freeze is not checked for this company.)",
};
