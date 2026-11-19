// Budgets, requests to buy (requisitions) and supplier quotations in `core`. The database enforces who may do what, that nobody approves
// their own request, the budget, and that a quotation is a real document from a verified supplier with no declared conflict.
// This module checks the input, uses the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { uploadDocument, type Vault } from "./evidence.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  budget_exceeded: "That is more than is left in the budget.",
  budget_not_found: "That budget was not found.",
  currency_mismatch: "The currency does not match.",
  requisition_not_open: "This request was already decided.",
  requisition_not_found: "That request was not found.",
  requisition_not_approved: "The request must be approved before quotations are recorded.",
  supplier_not_verified: "That supplier is not verified yet.",
  quotation_document_required: "Attach the supplier's quotation as a document.",
  conflict_declaration_required: "Declare your link to this supplier first, on the Suppliers screen.",
  conflict_of_interest: "You declared a link to this supplier, so someone else must do this.",
  reason_required: "Say why, in at least 5 characters.",
  "23514": "Check the details and try again.",
  "23505": "That supplier already has a quotation for this request.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

/** "1,250,000.50" becomes 125000050 (kobo). No floating point. Refuses anything else. */
export function parseNaira(value: unknown): number | null {
  const clean = String(value ?? "").replace(/[,\s₦]/g, "");
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  const minor = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || "0");
  return minor > 0 ? minor : null;
}

export type Budget = { id: string; name: string; amountMinor: number; committedMinor: number; currency: string; from: string; to: string };
export type Quote = { supplier: string; amountMinor: number; validUntil: string; evidence: string };
export type Request = { id: string; description: string; amountMinor: number; currency: string; state: string; by: string; mine: boolean; budget: string; reason: string | null; quotes: Quote[] };
export type SupplierOption = { id: string; name: string };

export async function overview(company: Owner, me: string): Promise<{ budgets: Budget[]; requests: Request[]; suppliers: SupplierOption[] }> {
  return withTenant(company.tenant, async (db) => {
    const b = await db.query("select id, name, amount_minor, committed_minor, currency, period_start, period_end from core.budgets order by created_at desc", []);
    const r = await db.query(
      `select r.id, r.description, r.amount_minor, r.currency, r.state, r.requested_by, r.decision_reason, i.display_name, bu.name as budget
         from core.requisitions r join core.identities i on i.id = r.requested_by join core.budgets bu on bu.id = r.budget_id order by r.created_at desc`, []);
    const q = await db.query("select q.id, q.requisition_id, q.amount_minor, q.valid_until, q.evidence_id, s.name from core.quotations q join core.suppliers s on s.id = q.supplier_id order by q.created_at", []);
    const s = await db.query("select id, name from core.suppliers where status = 'verified' order by name", []);
    const day = (v: unknown) => new Date(String(v)).toISOString().slice(0, 10);
    return {
      budgets: b.rows.map((x) => ({ id: String(x.id), name: String(x.name), amountMinor: Number(x.amount_minor), committedMinor: Number(x.committed_minor), currency: String(x.currency), from: day(x.period_start), to: day(x.period_end) })),
      requests: r.rows.map((x) => ({
        id: String(x.id), description: String(x.description), amountMinor: Number(x.amount_minor), currency: String(x.currency), state: String(x.state), by: String(x.display_name),
        mine: String(x.requested_by) === me, budget: String(x.budget), reason: x.decision_reason ? String(x.decision_reason) : null,
        quotes: q.rows.filter((y) => String(y.requisition_id) === String(x.id)).map((y) => ({ supplier: String(y.name), amountMinor: Number(y.amount_minor), validUntil: day(y.valid_until), evidence: String(y.evidence_id) })),
      })),
      suppliers: s.rows.map((x) => ({ id: String(x.id), name: String(x.name) })),
    };
  });
}

type Done = { ok: true; id?: string } | { error: string };

async function call(company: Owner, sql: string, values: unknown[]): Promise<Done> {
  try {
    const id = await withTenant(company.tenant, async (db) => (await db.query(sql, values)).rows[0]?.id);
    return id && UUID.test(String(id)) ? { ok: true, id: String(id) } : { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function createBudget(company: Owner, me: string, input: { name: unknown; naira: unknown; from: unknown; to: unknown }): Promise<Done> {
  const name = text(input.name, 80);
  const minor = parseNaira(input.naira);
  if (name.length < 2) return { error: "Write a name for the budget." };
  if (minor === null) return { error: "Write the amount in naira, for example 5,000,000." };
  if (!DAY.test(String(input.from)) || !DAY.test(String(input.to)) || String(input.to) < String(input.from)) return { error: "Choose a start date and an end date after it." };
  return call(company, "select core.create_budget($1::uuid,$2::uuid,$3,$4::bigint,$5,$6::date,$7::date,$8) as id", [company.tenant, me, name, minor, "NGN", String(input.from), String(input.to), "purchasing-screen"]);
}

export async function submitRequest(company: Owner, me: string, input: { description: unknown; naira: unknown; budget: unknown }): Promise<Done> {
  const description = text(input.description, 200);
  const minor = parseNaira(input.naira);
  if (description.length < 5) return { error: "Say what is needed, in at least 5 characters." };
  if (minor === null) return { error: "Write the amount in naira, for example 600,000." };
  if (!UUID.test(String(input.budget))) return { error: WORDS.budget_not_found };
  return call(company, "select core.submit_requisition($1::uuid,$2::uuid,$3,$4::bigint,$5,$6::uuid,$7) as id", [company.tenant, me, description, minor, "NGN", String(input.budget), "purchasing-screen"]);
}

export async function decideRequest(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.requisition_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 5) return { error: WORDS.reason_required };
  return call(company, "select core.decide_requisition($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) as id", [company.tenant, me, String(id), decision, why, "purchasing-screen"]);
}

export type QuoteInput = { requisition: unknown; supplier: unknown; naira: unknown; validUntil: unknown; name: unknown; mime: unknown; bytes: Buffer };

/** The quotation document is uploaded first (as evidence for the request), then the database records the quotation against it. */
export async function recordQuote(company: Owner, key: string, me: string, input: QuoteInput, vault?: Vault, today = new Date().toISOString().slice(0, 10)): Promise<Done> {
  if (!UUID.test(String(input.requisition)) || !UUID.test(String(input.supplier))) return { error: "Choose the request and the supplier." };
  const minor = parseNaira(input.naira);
  if (minor === null) return { error: "Write the quoted amount in naira." };
  if (!DAY.test(String(input.validUntil)) || String(input.validUntil) < today) return { error: "Choose a date the quotation is valid until, not in the past." };
  const uploaded = await uploadDocument(company, key, me, { type: "external_document", subjectType: "requisition", subjectRef: String(input.requisition), name: input.name, mime: input.mime, bytes: input.bytes }, vault);
  if ("error" in uploaded) return uploaded;
  return call(company, "select core.record_quotation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6,$7::date,$8::uuid,$9) as id",
    [company.tenant, me, String(input.requisition), String(input.supplier), minor, "NGN", String(input.validUntil), uploaded.id, "purchasing-screen"]);
}
