// Supplier monitoring: flags worth a second look, read from `core`. Read only; a flag never blocks anything and is not an accusation.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

export type Flag = { supplier: string; supplierName: string; flag: string; title: string; detail: string };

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
};

export const sayWhy = (error: unknown) =>
  plainCause(error) === "permission_denied" ? "Only the owner or an auditor can see these flags." : "That did not work. Nothing was changed.";

export async function listFlags(company: Owner, me: string): Promise<Flag[]> {
  return withTenant(company.tenant, async (db) => {
    const r = await db.query("select supplier_id, supplier, flag, detail from core.supplier_flags($1::uuid, $2::uuid)", [company.tenant, me]);
    return r.rows.map((x) => ({ supplier: String(x.supplier_id), supplierName: String(x.supplier), flag: String(x.flag), title: TITLES[String(x.flag)] ?? "Look at this supplier", detail: String(x.detail) }));
  });
}
