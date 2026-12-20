// A six-number code is accepted ONCE. Matching the code is not enough: the 30-second time-step it belongs to is claimed, and a second
// claim of the same step for the same phone key is refused, whichever route or application instance it arrives on.
//
// Where the claim lives:
//  - With the core database and migration 073: one row per (phone key fingerprint, time-step). The insert is the atomic claim, so the
//    protection holds across every application instance.
//  - Without the core database, or before 073 is applied: an in-memory record in this process only. That stops reuse inside one
//    running instance and NOT across instances. It is a stated weaker mode, never presented as the strong one.
// If the core database is in use and cannot be asked, the answer is "unavailable" and the caller refuses the action. A code is never
// accepted because the check could not be made.
import { createHash } from "node:crypto";
import { coreEnabled, withoutTenant } from "./core.server";

export type Claim = "claimed" | "replayed" | "unavailable";

/** A fingerprint of the phone key. The database never sees the secret itself. Different phone keys never share a fingerprint. */
export const factorRef = (secret: string): string => createHash("sha256").update(`oasward-totp-factor:${secret}`).digest("hex");

const local = new Map<string, number>();
/** For tests: forget this process's claims, as a second application instance would not have them. */
export function forgetLocalClaims(): void { local.clear(); }

function claimLocally(ref: string, step: number): Claim {
  const now = Date.now();
  for (const [key, at] of local) if (now - at > 3 * 60 * 1000) local.delete(key);
  const key = `${ref}:${step}`;
  if (local.has(key)) return "replayed";
  local.set(key, now);
  return "claimed";
}

export async function claimTotpStep(ref: string, step: number): Promise<Claim> {
  if (!coreEnabled()) return claimLocally(ref, step);
  try {
    const won = await withoutTenant(async (db) => {
      const out = await db.query("select core.claim_totp_step($1, $2::bigint) as won", [ref, String(step)]);
      return out.rows[0].won === true;
    }, "auth");
    return won ? "claimed" : "replayed";
  } catch (error) {
    // 42883: migration 073 is not applied here, so the shared claim does not exist. Fall back to the weaker in-process one.
    if ((error as { code?: unknown } | null)?.code === "42883") return claimLocally(ref, step);
    console.error(JSON.stringify({ event: "totp_claim_unavailable" }));
    return "unavailable";
  }
}
