// A company's records, for its owner to keep. Read only. Account numbers are left out on purpose: the export is a record of what was decided and by whom,
// not a copy of bank details. Documents themselves are not included, only their fingerprints, states and scan results.
import { withTenant } from "./core.server";
import type { Owner } from "./support.server";

const TABLES: { name: string; sql: string }[] = [
  { name: "budgets", sql: "select to_jsonb(t) as r from core.budgets t order by created_at" },
  { name: "requisitions", sql: "select to_jsonb(t) as r from core.requisitions t order by created_at" },
  { name: "suppliers", sql: "select to_jsonb(t) as r from core.suppliers t order by created_at" },
  { name: "supplier_bank_accounts", sql: "select to_jsonb(t) - 'account_no' as r from core.supplier_bank_accounts t order by created_at" },
  { name: "quotations", sql: "select to_jsonb(t) as r from core.quotations t order by created_at" },
  { name: "purchase_orders", sql: "select to_jsonb(t) as r from core.purchase_orders t order by created_at" },
  { name: "deliveries", sql: "select to_jsonb(t) as r from core.deliveries t order by created_at" },
  { name: "invoices", sql: "select to_jsonb(t) - 'account_no' as r from core.invoices t order by created_at" },
  { name: "payments", sql: "select to_jsonb(t) - 'account_no' - 'confirmed_account_no' as r from core.payments t order by created_at" },
  { name: "payment_mismatch_resolutions", sql: "select to_jsonb(t) as r from core.payment_mismatch_resolutions t order by resolved_at" },
  { name: "evidence", sql: "select to_jsonb(t) - 'storage_ref' as r from core.evidence_objects t order by created_at" },
  { name: "audit_events", sql: "select to_jsonb(t) as r from core.audit_events t order by seq limit 100000" },
];

export async function exportCompany(company: Owner): Promise<{ exportedAt: string; company: string; tables: Record<string, unknown[]>; note: string }> {
  const tables: Record<string, unknown[]> = {};
  await withTenant(company.tenant, async (db) => {
    for (const t of TABLES) tables[t.name] = (await db.query(t.sql, [])).rows.map((row) => row.r);
  });
  return {
    exportedAt: new Date().toISOString(), company: company.tenant, tables,
    note: "Bank account numbers and stored file locations are left out. Documents are not included, only their fingerprints, states and scan results. Audit events are capped at 100,000.",
  };
}
