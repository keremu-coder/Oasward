// Suppliers, supplier bank accounts and conflict declarations in `core` (the first data-entry slice of procurement).
// The database enforces who may do what and that a different person verifies. This module checks the input, talks to the database
// with the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { sealAccount } from "./accounts.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

export type AccountDoc = { id: string; state: string; by: string; mine: boolean };
export type Account = { id: string; bank: string; last4: string; name: string; status: string; mine: boolean; docs: AccountDoc[] };
export type SupplierRow = {
  id: string; name: string; registration: string | null; status: string; proposedBy: string; mine: boolean;
  accounts: Account[]; myDeclaration: string | null;
};

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  registration_required: "A supplier needs a registration number before it can be verified.",
  supplier_not_pending: "This supplier was already decided.",
  supplier_not_found: "That supplier was not found.",
  "23514": "Check the details. Names need 2 or more letters and the account number must be exactly 10 digits.",
  "23505": "That already exists.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RELATIONS = ["none", "family", "ownership", "employment", "financial", "other"] as const;

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

export async function listSuppliers(company: Owner, me: string): Promise<SupplierRow[]> {
  return withTenant(company.tenant, async (db) => {
    const suppliers = await db.query(
      `select s.id, s.name, s.registration_no, s.status, s.proposed_by, i.display_name as proposer,
              (select relationship from core.interest_declarations d where d.supplier_id = s.id and d.tenant_id = s.tenant_id and d.identity_id = $1::uuid order by d.id desc limit 1) as mine
         from core.suppliers s join core.identities i on i.id = s.proposed_by order by s.created_at desc`, [me]);
    const accounts = await db.query("select id, supplier_id, bank_name, core.acct_last4(account_no) as last4, account_name, status, proposed_by from core.supplier_bank_accounts where status <> 'superseded' order by created_at", []);
    const docs = await db.query(
      `select e.id, e.subject_ref, e.state, e.submitted_by, i.display_name from core.evidence_objects e join core.identities i on i.id = e.submitted_by
        where e.subject_type = 'supplier_bank_account' and e.evidence_type = 'bank_confirmation' order by e.event_at`, []);
    return suppliers.rows.map((row) => ({
      id: String(row.id), name: String(row.name), registration: row.registration_no ? String(row.registration_no) : null, status: String(row.status),
      proposedBy: String(row.proposer), mine: String(row.proposed_by) === me, myDeclaration: row.mine ? String(row.mine) : null,
      accounts: accounts.rows.filter((a) => String(a.supplier_id) === String(row.id)).map((a) => ({ id: String(a.id), bank: String(a.bank_name), last4: String(a.last4), name: String(a.account_name), status: String(a.status), mine: String(a.proposed_by) === me,
        docs: docs.rows.filter((d) => String(d.subject_ref) === String(a.id)).map((d) => ({ id: String(d.id), state: String(d.state), by: String(d.display_name), mine: String(d.submitted_by) === me })) })),
    }));
  });
}

type Done = { ok: true; id?: string } | { error: string };

async function call(company: Owner, sql: string, values: unknown[]): Promise<Done> {
  try {
    const id = await withTenant(company.tenant, async (db) => (await db.query(sql, values)).rows[0]?.id);
    return id ? { ok: true, id: String(id) } : { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function proposeSupplier(company: Owner, me: string, input: { name: unknown; registration: unknown; tax: unknown }): Promise<Done> {
  const name = text(input.name, 120);
  if (name.length < 2) return { error: "Write the supplier's name." };
  return call(company, "select core.propose_supplier($1::uuid,$2::uuid,$3,$4,$5,$6) as id", [company.tenant, me, name, text(input.registration, 60), text(input.tax, 60), "suppliers-screen"]);
}

export async function verifySupplier(company: Owner, me: string, supplier: unknown): Promise<Done> {
  if (!UUID.test(String(supplier))) return { error: sayWhy(new Error("supplier_not_found")) };
  return call(company, "select core.verify_supplier($1::uuid,$2::uuid,$3::uuid,$4) as id", [company.tenant, me, String(supplier), "suppliers-screen"]);
}

export async function proposeAccount(company: Owner, me: string, input: { supplier: unknown; bank: unknown; accountNo: unknown; accountName: unknown }): Promise<Done> {
  if (!UUID.test(String(input.supplier))) return { error: sayWhy(new Error("supplier_not_found")) };
  const accountNo = text(input.accountNo, 20).replace(/\s/g, "");
  if (!/^[0-9]{10}$/.test(accountNo)) return { error: WORDS["23514"] };
  const bank = text(input.bank, 80), accountName = text(input.accountName, 120);
  if (bank.length < 2 || accountName.length < 2) return { error: WORDS["23514"] };
  return call(company, "select core.propose_bank_account($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7) as id", [company.tenant, me, String(input.supplier), bank, sealAccount(company.tenant, accountNo), accountName, "suppliers-screen"]);
}

export async function declareInterest(company: Owner, me: string, input: { supplier: unknown; relationship: unknown; note: unknown }): Promise<Done> {
  if (!UUID.test(String(input.supplier))) return { error: sayWhy(new Error("supplier_not_found")) };
  const relationship = RELATIONS.find((item) => item === input.relationship);
  if (!relationship) return { error: "Choose how you are linked to this supplier, or choose none." };
  const note = text(input.note, 300);
  if (relationship !== "none" && note.length < 5) return { error: "Say in a few words what the link is." };
  return call(company, "select core.declare_interest($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) as id", [company.tenant, me, String(input.supplier), relationship, note, "suppliers-screen"]);
}
