// The mirror of the live book (roadmap D4, strangler). After the live app saves an owner decision, the same
// decision is copied into the `core` database so the two can be compared. The mirror never decides anything:
// it runs only after the live save succeeded, and a failure here is logged and ignored, never shown to the person.
import { coreEnabled, recordStepUp, withoutTenant, withTenant } from "./core.server";
import type { Decision, Ledger, Payment } from "./ledger";

/** A log line may say what kind of failure it was, never what was in the database. Only a database error code or a lowercase word gets through. */
export function plainCause(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const word = String((error as Error | null)?.message ?? "").split(/[:\s]/)[0];
  const coded = /^[a-z_]{3,40}$/.test(word);
  // Every deliberate refusal our database functions raise ("payment_frozen: ...", "permission_denied: ...") reaches the app with the generic
  // SQLSTATE P0001. Reporting P0001 would hide which refusal it was: the plain wording would never show and the refusal would never be
  // recorded. So for P0001 only, the leading coded word is the cause. Every other database code is still reported as the code.
  if (code === "P0001" && coded) return word;
  if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  return coded ? word : "error";
}

export function mirrorOn(): boolean {
  return coreEnabled() && process.env.MAVREN_CORE_MIRROR === "on";
}

export type Mirrored = { payment: string; decision: "release" | "reject"; reason: string };

/** Owner decisions that exist in the new ledger but not in the stored one. Finance releases under the line are not critical holds, so they are left out. */
export function newOwnerDecisions(before: Ledger, after: Ledger): Mirrored[] {
  const out: Mirrored[] = [];
  const take = (kind: "release" | "reject", now: Record<string, Decision>, was: Record<string, Decision>) => {
    for (const [payment, d] of Object.entries(now ?? {})) {
      if (was?.[payment] || d.by !== "chairman") continue;
      const reason = String(d.reason ?? "").trim();
      out.push({ payment, decision: kind, reason: reason.length >= 10 ? reason : `${reason || "Owner decision"} (live book)` });
    }
  };
  take("release", after.released, before.released);
  take("reject", after.rejected, before.rejected);
  return out;
}

// Whole naira to kobo. Exact for any amount below 90 trillion, far above any payment.
const minor = (naira: number) => Math.round(naira) * 100;

export type Company = { key: string; name: string; ownerName: string };

/** Copies the decisions. Returns how many were mirrored. Never throws. */
export async function mirrorDecisions(company: Company, decisions: Mirrored[], payments: Payment[]): Promise<number> {
  if (!mirrorOn() || decisions.length === 0) return 0;
  let done = 0;
  try {
    const org = await withoutTenant(async (db) => {
      const out = await db.query("select core.legacy_org($1,$2,$3,$4) as org", [company.key, company.name, company.ownerName, "mirror"]);
      return out.rows[0].org as { tenant_id: string; owner_identity_id: string };
    });
    for (const d of decisions) {
      const pay = payments.find((item) => item.id === d.payment);
      if (!pay || !(pay.amount > 0)) continue;
      try {
        const step = await recordStepUp(org.tenant_id, org.owner_identity_id, "totp");
        await withTenant(org.tenant_id, (db) =>
          db.query("select core.shadow_decide($1::uuid,$2::uuid,$3,$4::bigint,$5,$6,$7,$8,$9::uuid,$10)", [
            org.tenant_id, org.owner_identity_id, `${company.key}:${d.payment}`, minor(pay.amount).toString(), /^[A-Z]{3}$/.test(pay.currency ?? "") ? String(pay.currency) : "NGN",
            pay.purpose, d.decision, d.reason, step, "mirror",
          ]),
        );
        done += 1;
      } catch (error) {
        console.error("core mirror: one decision was not copied", plainCause(error));
      }
    }
  } catch (error) {
    console.error("core mirror: not available", plainCause(error));
  }
  return done;
}

export type Reconciliation = { agree: number; missingInCore: string[]; onlyInCore: string[]; different: string[] };

/** Compares the live book's owner decisions with the mirror. Ids and counts only. */
export async function reconcile(company: Company, ledger: Ledger): Promise<Reconciliation> {
  const live = new Map<string, string>();
  for (const [id, d] of Object.entries(ledger.released ?? {})) if (d.by === "chairman") live.set(`${company.key}:${id}`, "RELEASED_BY_OWNER");
  for (const [id, d] of Object.entries(ledger.rejected ?? {})) if (d.by === "chairman") live.set(`${company.key}:${id}`, "REJECTED_BY_OWNER");
  const org = await withoutTenant(async (db) => {
    const out = await db.query("select core.legacy_org($1,$2,$3,$4) as org", [company.key, company.name, company.ownerName, "reconcile"]);
    return out.rows[0].org as { tenant_id: string };
  });
  const core = new Map<string, string>();
  await withTenant(org.tenant_id, async (db) => {
    const out = await db.query("select payment, state from core.shadow_state($1::uuid)", [org.tenant_id]);
    for (const row of out.rows) core.set(String(row.payment), String(row.state));
  });
  const result: Reconciliation = { agree: 0, missingInCore: [], onlyInCore: [], different: [] };
  for (const [key, state] of live) {
    const mine = core.get(key);
    if (mine === undefined) result.missingInCore.push(key.slice(company.key.length + 1));
    else if (mine === state) result.agree += 1;
    else result.different.push(key.slice(company.key.length + 1));
  }
  for (const key of core.keys()) if (!live.has(key)) result.onlyInCore.push(key.slice(company.key.length + 1));
  return result;
}

/**
 * Copies owner decisions the mirror missed, such as ones made before it was switched on. Each copy says in its reason that it
 * was copied later, because the core record carries today's time, not the time of the original decision.
 */
export async function backfill(company: Company, ledger: Ledger, payments: Payment[]): Promise<{ copied: number; stillMissing: string[] }> {
  const empty = { released: {}, rejected: {} } as unknown as Ledger;
  const gap = (await reconcile(company, ledger)).missingInCore;
  const todo = newOwnerDecisions(empty, ledger)
    .filter((d) => gap.includes(d.payment))
    .map((d) => ({ ...d, reason: `${d.reason} (copied later from the live book)` }));
  const copied = await mirrorDecisions(company, todo, payments);
  return { copied, stillMissing: (await reconcile(company, ledger)).missingInCore };
}
