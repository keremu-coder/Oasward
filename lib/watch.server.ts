// Supplier monitoring: flags worth a second look, read from `core`. Read only; a flag never blocks anything and is not an accusation.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";
import { labelForRule, type Label } from "./classify";

export type Flag = { supplier: string; supplierName: string; flag: string; label: Label; title: string; detail: string; explained?: { reason: string; until: string; id: string } };

export const EXPLAINABLE = ["repeated_invoice_amount", "shared_bank_account"];

const TITLES: Record<string, string> = {
  account_recently_verified: "New bank account",
  account_changed_before: "Bank account was changed",
  shared_bank_account: "Same bank account as another supplier",
  declared_link: "A staff member declared a link",
  invoices_just_under_limit: "Invoices just under the approval limit",
  repeated_invoice_amount: "Same invoice amount more than once",
  orders_without_competition: "Orders without three quotations",
  invoices_split_under_limit: "Several invoices that together pass the approval limit",
  near_duplicate_invoice: "Two invoices almost the same amount",
  supplier_shared_identity: "Same registration or tax number as another supplier",
  duplicate_invoice_number: "Same invoice number sent again",
  invoices_clustered_large: "Several large invoices of almost the same amount",
};

export const sayWhy = (error: unknown) =>
  plainCause(error) === "permission_denied" ? "Only the owner or an auditor can see these flags." : "That did not work. Nothing was changed.";

const key = (detail: string) => detail.trim().replace(/^[0-9]+ /, "");

export async function listFlags(company: Owner, me: string): Promise<Flag[]> {
  return withTenant(company.tenant, async (db) => {
    const r = await db.query("select supplier_id, supplier, flag, detail from core.supplier_flags($1::uuid, $2::uuid)", [company.tenant, me]);
    const e = await db.query("select id, supplier_id, flag, finding_key, reason, expires_at from core.active_flag_explanations($1::uuid, $2::uuid)", [company.tenant, me]);
    return r.rows.map((x) => {
      const hit = e.rows.find((y) => String(y.supplier_id) === String(x.supplier_id) && y.flag === x.flag && y.finding_key === key(String(x.detail)));
      return {
        supplier: String(x.supplier_id), supplierName: String(x.supplier), flag: String(x.flag), label: labelForRule(String(x.flag)), title: TITLES[String(x.flag)] ?? "Look at this supplier", detail: String(x.detail),
        ...(hit ? { explained: { id: String(hit.id), reason: String(hit.reason), until: new Date(String(hit.expires_at)).toISOString().slice(0, 10) } } : {}),
      };
    });
  });
}

/** The owner explains one flag. It stays on the screen, marked, until it expires or is withdrawn. */
export async function explainFlag(company: Owner, me: string, input: { supplier: unknown; flag: unknown; detail: unknown; reason: unknown; days: unknown }): Promise<{ ok: true } | { error: string }> {
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const days = Number(input.days);
  if (typeof input.supplier !== "string" || typeof input.flag !== "string" || !EXPLAINABLE.includes(input.flag) || typeof input.detail !== "string") return { error: "This flag cannot be explained away." };
  if (reason.length < 10) return { error: "Write why, in at least 10 characters." };
  if (!Number.isInteger(days) || days < 1 || days > 365) return { error: "Choose between 1 and 365 days." };
  try {
    await withTenant(company.tenant, (db) => db.query("select core.explain_flag($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8)", [company.tenant, me, input.supplier, input.flag, input.detail, reason, days, `flag-${Date.now()}`]));
    return { ok: true };
  } catch (error) {
    const cause = plainCause(error);
    return { error: cause === "permission_denied" ? "Only the owner can explain a flag." : cause === "conflict_of_interest" ? "You declared a link to this supplier, so you cannot explain its flags." : cause === "finding_not_found" ? "That finding has changed. Reload and look again." : "That did not work. Nothing was changed." };
  }
}

export async function withdrawExplanation(company: Owner, me: string, id: unknown): Promise<{ ok: true } | { error: string }> {
  if (typeof id !== "string") return { error: "Choose an explanation." };
  try {
    await withTenant(company.tenant, (db) => db.query("select core.withdraw_flag_explanation($1::uuid,$2::uuid,$3::uuid,$4)", [company.tenant, me, id, `flag-${Date.now()}`]));
    return { ok: true };
  } catch {
    return { error: "That did not work. Nothing was changed." };
  }
}
