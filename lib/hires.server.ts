// Hired equipment and subcontractors in `core`: an agreement with a rate and a number of days, days logged by the site and confirmed by someone else,
// claims paid only for confirmed days at the agreed rate. The database enforces every rule and every difference of person. No money moves here.
import { recordIfRefused } from "./securityaudit.server";
import { withTenant } from "./core.server";
import { parseNaira } from "./purchasing.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const units = (value: unknown): number | null => {
  const n = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 && n <= 99999 && Math.round(n * 10) / 10 === n ? n : null;
};

const WORDS: Record<string, string> = {
  payment_frozen: "Payments are frozen. This claim cannot be approved until the owner lifts the payment freeze. Nothing was changed.",
  payment_freeze_requires_read_committed: "The payment freeze could not be checked safely for this step, so it was refused. Nothing was changed.",
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  kind_invalid: "Choose equipment or subcontract.",
  amount_invalid: "Write the rate in naira and the number of units.",
  project_not_found: "That project was not found.",
  project_not_active: "That project is not active.",
  supplier_not_found: "That supplier was not found.",
  supplier_not_verified: "Only a verified supplier can be hired.",
  order_mismatch: "That order is not with this supplier.",
  agreement_not_found: "That hire was not found.",
  agreement_out_of_order: "That hire was already decided.",
  agreement_not_active: "That hire is not active.",
  over_budget: "This would take the project above its budget, counting what is spent and already committed.",
  reason_required: "Say why, in at least 10 characters.",
  claim_waiting: "Decide the waiting claim first.",
  date_out_of_range: "Log a day within the last 30 days, not the future.",
  units_invalid: "A day is at most 1. Write the units worked.",
  day_already_logged: "That day is already logged for this hire.",
  log_not_found: "That entry was not found.",
  log_out_of_order: "That entry was already decided.",
  beyond_agreed: "Confirmed units would pass the agreed number.",
  claim_exceeds_confirmed: "The claim is for more than the confirmed units still left to claim.",
  invoice_ref_required: "Write the supplier's invoice number.",
  claim_not_found: "That claim was not found.",
  claim_out_of_order: "That claim was already decided.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Agreement = { id: string; project: string; supplier: string; kind: string; description: string; unit: string; rateMinor: number; agreedUnits: number; ceilingMinor: number; state: string; by: string; mine: boolean; reason: string | null; loggedUnits: number; confirmedUnits: number; claimedUnits: number; certifiedMinor: number };
export type Entry = { id: string; agreement: string; date: string; units: number; note: string | null; by: string; mine: boolean };
export type Claim = { id: string; agreement: string; units: number; amountMinor: number; invoice: string; by: string; mine: boolean };
export type Choice = { id: string; label: string };

export async function overview(company: Owner, me: string): Promise<{ agreements: Agreement[]; waitingDays: Entry[]; waitingClaims: Claim[]; projects: Choice[]; suppliers: Choice[] }> {
  return withTenant(company.tenant, async (db) => {
    const a = await db.query(
      `select a.id, pr.code, s.name as supplier, a.kind, a.description, a.unit, a.rate_minor, a.agreed_units, a.ceiling_minor, a.state, a.proposed_by, a.decision_reason, p.display_name,
              coalesce((select sum(units) from core.hire_logs l where l.agreement_id = a.id and l.state <> 'REJECTED'), 0) as logged,
              coalesce((select sum(units) from core.hire_logs l where l.agreement_id = a.id and l.state = 'CONFIRMED'), 0) as confirmed,
              coalesce((select sum(units) from core.hire_claims c where c.agreement_id = a.id and c.state <> 'REJECTED'), 0) as claimed,
              coalesce((select sum(amount_minor) from core.hire_claims c where c.agreement_id = a.id and c.state = 'APPROVED'), 0) as certified
         from core.hire_agreements a join core.projects pr on pr.id = a.project_id and pr.tenant_id = a.tenant_id join core.suppliers s on s.id = a.supplier_id and s.tenant_id = a.tenant_id
         join core.identities p on p.id = a.proposed_by order by a.state = 'CLOSED' or a.state = 'REJECTED', a.created_at desc limit 60`, []);
    const g = await db.query(
      `select l.id, l.agreement_id, l.work_date, l.units, l.note, l.logged_by, p.display_name from core.hire_logs l join core.identities p on p.id = l.logged_by where l.state = 'LOGGED' order by l.work_date`, []);
    const c = await db.query(
      `select c.id, c.agreement_id, c.units, c.amount_minor, c.invoice_ref, c.claimed_by, p.display_name from core.hire_claims c join core.identities p on p.id = c.claimed_by where c.state = 'SUBMITTED' order by c.created_at`, []);
    const pr = await db.query("select id, code, name from core.projects where state = 'ACTIVE' order by code", []);
    const su = await db.query("select id, name from core.suppliers where status = 'verified' order by lower(name)", []);
    return {
      agreements: a.rows.map((x) => ({
        id: String(x.id), project: String(x.code), supplier: String(x.supplier), kind: String(x.kind), description: String(x.description), unit: String(x.unit), rateMinor: Number(x.rate_minor), agreedUnits: Number(x.agreed_units),
        ceilingMinor: Number(x.ceiling_minor), state: String(x.state), by: String(x.display_name), mine: String(x.proposed_by) === me, reason: x.decision_reason ? String(x.decision_reason) : null,
        loggedUnits: Number(x.logged), confirmedUnits: Number(x.confirmed), claimedUnits: Number(x.claimed), certifiedMinor: Number(x.certified),
      })),
      waitingDays: g.rows.map((x) => ({ id: String(x.id), agreement: String(x.agreement_id), date: new Date(String(x.work_date)).toISOString().slice(0, 10), units: Number(x.units), note: x.note ? String(x.note) : null, by: String(x.display_name), mine: String(x.logged_by) === me })),
      waitingClaims: c.rows.map((x) => ({ id: String(x.id), agreement: String(x.agreement_id), units: Number(x.units), amountMinor: Number(x.amount_minor), invoice: String(x.invoice_ref), by: String(x.display_name), mine: String(x.claimed_by) === me })),
      projects: pr.rows.map((x) => ({ id: String(x.id), label: `${x.code}, ${x.name}` })),
      suppliers: su.rows.map((x) => ({ id: String(x.id), label: String(x.name) })),
    };
  });
}

type Done = { ok: true } | { error: string };

async function call(company: Owner, sql: string, values: unknown[], audit?: { actor: string; type: string; ref: string }): Promise<Done> {
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query(sql, values);
    });
    return { ok: true };
  } catch (error) {
    if (audit) await recordIfRefused(company.tenant, audit.actor, { type: audit.type, ref: audit.ref }, error);
    return { error: sayWhy(error) };
  }
}

export async function proposeHire(company: Owner, me: string, input: { project: unknown; supplier: unknown; kind: unknown; description: unknown; unit: unknown; naira: unknown; units: unknown }): Promise<Done> {
  if (!UUID.test(String(input.project))) return { error: WORDS.project_not_found };
  if (!UUID.test(String(input.supplier))) return { error: WORDS.supplier_not_found };
  if (input.kind !== "EQUIPMENT" && input.kind !== "SUBCONTRACT") return { error: WORDS.kind_invalid };
  const description = text(input.description, 120);
  const unit = text(input.unit, 20) || "day";
  if (description.length < 3) return { error: "Say what is hired, such as a 50 tonne crane." };
  if (unit.length < 2) return { error: "Write the unit, such as day." };
  const rate = parseNaira(input.naira);
  const count = units(input.units);
  if (rate === null || rate < 1 || count === null) return { error: WORDS.amount_invalid };
  return call(company, "select core.propose_hire($1::uuid,$2::uuid,$3::uuid,$4::uuid,null,$5,$6,$7,$8::bigint,$9::numeric,$10)", [company.tenant, me, String(input.project), String(input.supplier), input.kind, description, unit, rate, count, "hires-screen"]);
}

export async function decideHire(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.agreement_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_hire($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why, "hires-screen"], { actor: me, type: "hire_claim", ref: String(id) });
}

export async function closeHire(company: Owner, me: string, id: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.agreement_not_found };
  return call(company, "select core.close_hire($1::uuid,$2::uuid,$3::uuid,$4)", [company.tenant, me, String(id), "hires-screen"]);
}

export async function logDays(company: Owner, me: string, input: { agreement: unknown; date: unknown; units: unknown; note: unknown }): Promise<Done> {
  if (!UUID.test(String(input.agreement))) return { error: WORDS.agreement_not_found };
  if (!DATE.test(String(input.date))) return { error: "Choose the day." };
  const count = units(input.units);
  if (count === null) return { error: WORDS.units_invalid };
  return call(company, "select core.log_hire_days($1::uuid,$2::uuid,$3::uuid,$4::date,$5::numeric,$6,$7)", [company.tenant, me, String(input.agreement), String(input.date), count, text(input.note, 200) || null, "hires-screen"]);
}

export async function confirmDays(company: Owner, me: string, id: unknown, decision: unknown): Promise<Done> {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1) return { error: WORDS.log_not_found };
  if (decision !== "confirm" && decision !== "reject") return { error: "Choose confirm or reject." };
  return call(company, "select core.confirm_hire_days($1::uuid,$2::uuid,$3::bigint,$4,$5)", [company.tenant, me, n, decision, "hires-screen"]);
}

export async function submitClaim(company: Owner, me: string, input: { agreement: unknown; units: unknown; invoice: unknown }): Promise<Done> {
  if (!UUID.test(String(input.agreement))) return { error: WORDS.agreement_not_found };
  const count = units(input.units);
  if (count === null) return { error: WORDS.units_invalid };
  const invoice = text(input.invoice, 60);
  if (invoice.length < 1) return { error: WORDS.invoice_ref_required };
  return call(company, "select core.submit_hire_claim($1::uuid,$2::uuid,$3::uuid,$4::numeric,$5,$6)", [company.tenant, me, String(input.agreement), count, invoice, "hires-screen"]);
}

export async function decideClaim(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.claim_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_hire_claim($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why, "hires-screen"]);
}
