// Casual and daily-paid labour in `core`: workers paid by the day only after someone else met them in person, and crew sheets that a different person approves.
// The database enforces every rule and every difference of person. This module checks the input, uses the restricted login, and says why in plain words.
import { recordIfRefused } from "./securityaudit.server";
import { withTenant } from "./core.server";
import { last4, sealAccount } from "./accounts.server";
import { parseNaira } from "./purchasing.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  payment_frozen: "Payments are frozen. This sheet cannot be approved until the owner lifts the payment freeze. Nothing was changed.",
  payment_freeze_requires_read_committed: "The payment freeze could not be checked safely for this step, so it was refused. Nothing was changed.",
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  account_shared: "Another worker who has not left already uses this bank account.",
  account_belongs_to_supplier: "That bank account belongs to a supplier.",
  worker_not_found: "That worker was not found.",
  worker_left: "That worker has left.",
  worker_evidence_required: "Upload evidence that you met this worker in person first, and have it accepted by a different person.",
  worker_evidence_old: "This evidence is not newer than the last confirmation. Upload a new photo or sheet.",
  worker_not_payable: "A worker on the sheet is not confirmed in person, or the confirmation is older than 90 days.",
  worker_twice: "A worker is listed twice on this sheet.",
  worker_already_on_a_sheet: "A worker on this sheet is already on a sheet for that day.",
  amount_invalid: "Write the daily rate in naira.",
  project_not_found: "That project was not found.",
  project_not_active: "That project is not active.",
  date_out_of_range: "A crew sheet is for a day within the last 14 days, not the future.",
  lines_invalid: "List between 1 and 200 workers.",
  days_invalid: "Each worker is a full day or a half day.",
  sheet_not_found: "That crew sheet was not found.",
  sheet_out_of_order: "That crew sheet was already decided.",
  reason_required: "Say why, in at least 10 characters.",
  over_budget: "This would take the project above its budget.",
  "23514": "Check the details. The account number must be 10 digits.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Doc = { id: string; state: string; by: string; mine: boolean };
export type Casual = { id: string; name: string; trade: string; rateMinor: number; bank: string; last4: string; state: string; proposer: string; mineProposed: boolean; verifiedAt: string | null; docs: Doc[] };
export type Sheet = { id: string; project: string; date: string; workers: number; totalMinor: number; state: string; by: string; mine: boolean; reason: string | null };
export type ProjectChoice = { id: string; code: string; name: string };

export async function overview(company: Owner, me: string): Promise<{ workers: Casual[]; sheets: Sheet[]; projects: ProjectChoice[] }> {
  return withTenant(company.tenant, async (db) => {
    const w = await db.query(
      `select w.id, w.name, w.trade, w.daily_rate_minor, w.bank_name, w.account_number, w.state, w.proposed_by, w.verified_at, p.display_name
         from core.casual_workers w join core.identities p on p.id = w.proposed_by order by w.state = 'LEFT', lower(w.name)`, []);
    const e = await db.query(
      `select e.id, e.subject_ref, e.state, e.submitted_by, p.display_name from core.evidence_objects e join core.identities p on p.id = e.submitted_by
        where e.subject_type = 'casual_worker' and e.evidence_type in ('inspection', 'physical_measurement') order by e.event_at`, []);
    const s = await db.query(
      `select s.id, pr.code, s.work_date, s.line_count, s.total_minor, s.state, s.submitted_by, s.decision_reason, p.display_name
         from core.crew_sheets s join core.projects pr on pr.id = s.project_id and pr.tenant_id = s.tenant_id join core.identities p on p.id = s.submitted_by
        order by s.work_date desc, s.created_at desc limit 30`, []);
    const pr = await db.query("select id, code, name from core.projects where state = 'ACTIVE' order by code", []);
    return {
      workers: w.rows.map((x) => ({
        id: String(x.id), name: String(x.name), trade: String(x.trade), rateMinor: Number(x.daily_rate_minor), bank: String(x.bank_name), last4: last4(String(x.account_number)),
        state: String(x.state), proposer: String(x.display_name), mineProposed: String(x.proposed_by) === me, verifiedAt: x.verified_at ? new Date(String(x.verified_at)).toISOString().slice(0, 10) : null,
        docs: e.rows.filter((y) => String(y.subject_ref) === String(x.id)).map((y) => ({ id: String(y.id), state: String(y.state), by: String(y.display_name), mine: String(y.submitted_by) === me })),
      })),
      sheets: s.rows.map((x) => ({ id: String(x.id), project: String(x.code), date: new Date(String(x.work_date)).toISOString().slice(0, 10), workers: Number(x.line_count), totalMinor: Number(x.total_minor), state: String(x.state), by: String(x.display_name), mine: String(x.submitted_by) === me, reason: x.decision_reason ? String(x.decision_reason) : null })),
      projects: pr.rows.map((x) => ({ id: String(x.id), code: String(x.code), name: String(x.name) })),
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

export async function proposeCasual(company: Owner, me: string, input: { name: unknown; trade: unknown; naira: unknown; bank: unknown; account: unknown }): Promise<Done> {
  const name = text(input.name, 80);
  const trade = text(input.trade, 60);
  const bank = text(input.bank, 40);
  const account = String(input.account ?? "").replace(/\s/g, "");
  if (name.length < 3) return { error: "Write the worker's full name." };
  if (trade.length < 2) return { error: "Write the trade, such as welder or rigger." };
  if (bank.length < 2) return { error: "Write the bank name." };
  if (!/^[0-9]{10}$/.test(account)) return { error: "The bank account number must be exactly 10 digits." };
  const rate = parseNaira(input.naira);
  if (rate === null || rate < 1) return { error: WORDS.amount_invalid };
  return call(company, "select core.propose_casual_worker($1::uuid,$2::uuid,$3,$4,$5::bigint,$6,$7,$8)", [company.tenant, me, name, trade, rate, bank, sealAccount(company.tenant, account), "crews-screen"]);
}

/** Uses the newest accepted in-person evidence for this worker that someone else supplied. */
export async function verifyCasual(company: Owner, me: string, worker: unknown): Promise<Done> {
  if (!UUID.test(String(worker))) return { error: WORDS.worker_not_found };
  try {
    await withTenant(company.tenant, async (db) => {
      const found = await db.query(
        "select id from core.evidence_objects where subject_type = 'casual_worker' and subject_ref = $1 and evidence_type in ('inspection','physical_measurement') and state = 'ACCEPTED' and submitted_by <> $2::uuid order by event_at desc limit 1", [String(worker), me]);
      if (!found.rows[0]) throw new Error("worker_evidence_required: none accepted");
      await db.query("select core.verify_casual_worker($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [company.tenant, me, String(worker), String(found.rows[0].id), "crews-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function endCasual(company: Owner, me: string, worker: unknown): Promise<Done> {
  if (!UUID.test(String(worker))) return { error: WORDS.worker_not_found };
  return call(company, "select core.end_casual_worker($1::uuid,$2::uuid,$3::uuid,$4)", [company.tenant, me, String(worker), "crews-screen"]);
}

export async function submitSheet(company: Owner, me: string, input: { project: unknown; date: unknown; lines: unknown }): Promise<Done> {
  if (!UUID.test(String(input.project))) return { error: WORDS.project_not_found };
  if (!DATE.test(String(input.date))) return { error: "Choose the working day." };
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 200) return { error: WORDS.lines_invalid };
  const lines: { worker: string; days: number }[] = [];
  for (const raw of input.lines as Record<string, unknown>[]) {
    const days = Number(raw?.days);
    if (!UUID.test(String(raw?.worker))) return { error: WORDS.worker_not_found };
    if (days !== 1 && days !== 0.5) return { error: WORDS.days_invalid };
    lines.push({ worker: String(raw.worker), days });
  }
  return call(company, "select core.submit_crew_sheet($1::uuid,$2::uuid,$3::uuid,$4::date,$5::jsonb,$6)", [company.tenant, me, String(input.project), String(input.date), JSON.stringify(lines), "crews-screen"]);
}

export async function decideSheet(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.sheet_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_crew_sheet($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why, "crews-screen"], { actor: me, type: "crew_sheet", ref: String(id) });
}
