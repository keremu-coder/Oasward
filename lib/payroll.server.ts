// Workforce and payroll in `core`: workers who are paid only after someone else met them in person, pay changes and payroll runs decided by someone who did not prepare them.
// The database enforces every rule and every difference of person. This module checks the input, uses the restricted login, and says why in plain words.
import { recordIfRefused } from "./securityaudit.server";
import { withTenant } from "./core.server";
import { last4, sealAccount } from "./accounts.server";
import { parseNaira } from "./purchasing.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  payment_frozen: "Payments are frozen. This payroll run cannot be approved until the owner lifts the payment freeze. Nothing was changed.",
  payment_freeze_requires_read_committed: "The payment freeze could not be checked safely for this step, so it was refused. Nothing was changed.",
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  account_shared: "Another worker who has not left already uses this bank account.",
  worker_not_found: "That worker was not found.",
  worker_left: "That worker has left.",
  worker_not_verified: "A worker in this run is no longer verified or the check is out of date. Prepare the run again.",
  worker_evidence_required: "Upload evidence that you met this worker in person first, and have it accepted by a different person.",
  worker_evidence_old: "This evidence is not newer than the last confirmation. Upload a new photo or sheet.",
  amount_invalid: "Write the pay in naira.",
  reason_required: "Say why, in at least 10 characters.",
  no_change: "That is the pay already.",
  pay_change_open: "A pay change for this worker is already waiting.",
  pay_change_not_found: "That pay change was not found.",
  pay_change_out_of_order: "That pay change was already decided.",
  month_invalid: "Write the month like 2026-11.",
  nobody_payable: "No worker is both confirmed in person and in date.",
  run_exists: "A payroll run for this month already exists.",
  run_not_found: "That payroll run was not found.",
  run_out_of_order: "That payroll run was already decided.",
  variance_reason_required: "The total is more than 10 percent above the last approved run. Write why, in at least 10 characters.",
  "23514": "Check the details. The account number must be 10 digits.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Doc = { id: string; state: string; by: string; mine: boolean };
export type Worker = { id: string; name: string; title: string; payMinor: number; bank: string; last4: string; state: string; proposer: string; mineProposed: boolean; verifiedAt: string | null; pendingChange: { id: string; to: number; reason: string; mine: boolean } | null; docs: Doc[] };
export type Run = { id: string; month: string; totalMinor: number; lines: number; leftOut: number; previousMinor: number | null; state: string; by: string; mine: boolean; reason: string | null };
export type Flag = { kind: string; name: string; detail: string };

export async function overview(company: Owner, me: string, canWatch: boolean): Promise<{ workers: Worker[]; runs: Run[]; flags: Flag[] }> {
  return withTenant(company.tenant, async (db) => {
    const w = await db.query(
      `select w.id, w.name, w.job_title, w.monthly_pay_minor, w.bank_name, w.account_number, w.state, w.proposed_by, w.verified_at, p.display_name
         from core.workers w join core.identities p on p.id = w.proposed_by order by w.state = 'LEFT', lower(w.name)`, []);
    const c = await db.query(`select id, worker_id, new_pay_minor, reason, requested_by from core.worker_pay_changes where state = 'REQUESTED'`, []);
    const e = await db.query(
      `select e.id, e.subject_ref, e.state, e.submitted_by, p.display_name from core.evidence_objects e join core.identities p on p.id = e.submitted_by
        where e.subject_type = 'worker' and e.evidence_type in ('inspection', 'physical_measurement') order by e.event_at`, []);
    const r = await db.query(
      `select r.id, r.month, r.total_minor, r.line_count, r.left_out_stale, r.previous_total_minor, r.state, r.prepared_by, r.decision_reason, p.display_name
         from core.payroll_runs r join core.identities p on p.id = r.prepared_by order by r.month desc limit 12`, []);
    let flags: Flag[] = [];
    if (canWatch) {
      const f = await db.query("select kind, worker_id, detail from core.payroll_flags($1::uuid,$2::uuid)", [company.tenant, me]);
      flags = f.rows.map((x) => ({ kind: String(x.kind), name: String(w.rows.find((y) => String(y.id) === String(x.worker_id))?.name ?? ""), detail: String(x.detail) }));
    }
    return {
      workers: w.rows.map((x) => {
        const change = c.rows.find((y) => String(y.worker_id) === String(x.id));
        return {
          id: String(x.id), name: String(x.name), title: String(x.job_title), payMinor: Number(x.monthly_pay_minor), bank: String(x.bank_name), last4: last4(String(x.account_number)),
          state: String(x.state), proposer: String(x.display_name), mineProposed: String(x.proposed_by) === me, verifiedAt: x.verified_at ? new Date(String(x.verified_at)).toISOString().slice(0, 10) : null,
          pendingChange: change ? { id: String(change.id), to: Number(change.new_pay_minor), reason: String(change.reason), mine: String(change.requested_by) === me } : null,
          docs: e.rows.filter((y) => String(y.subject_ref) === String(x.id)).map((y) => ({ id: String(y.id), state: String(y.state), by: String(y.display_name), mine: String(y.submitted_by) === me })),
        };
      }),
      runs: r.rows.map((x) => ({ id: String(x.id), month: String(x.month), totalMinor: Number(x.total_minor), lines: Number(x.line_count), leftOut: Number(x.left_out_stale), previousMinor: x.previous_total_minor === null || x.previous_total_minor === undefined ? null : Number(x.previous_total_minor), state: String(x.state), by: String(x.display_name), mine: String(x.prepared_by) === me, reason: x.decision_reason ? String(x.decision_reason) : null })),
      flags,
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

export async function proposeWorker(company: Owner, me: string, input: { name: unknown; title: unknown; naira: unknown; bank: unknown; account: unknown }): Promise<Done> {
  const name = text(input.name, 80);
  const title = text(input.title, 60);
  const bank = text(input.bank, 40);
  const account = String(input.account ?? "").replace(/\s/g, "");
  if (name.length < 3) return { error: "Write the worker's full name." };
  if (title.length < 2) return { error: "Write the job title." };
  if (bank.length < 2) return { error: "Write the bank name." };
  if (!/^[0-9]{10}$/.test(account)) return { error: "The bank account number must be exactly 10 digits." };
  const pay = parseNaira(input.naira);
  if (pay === null || pay < 1) return { error: WORDS.amount_invalid };
  return call(company, "select core.propose_worker($1::uuid,$2::uuid,$3,$4,$5::bigint,$6,$7,$8)", [company.tenant, me, name, title, pay, bank, sealAccount(company.tenant, account), "payroll-screen"]);
}

/** Uses the newest accepted in-person evidence for this worker that someone else supplied. */
export async function verifyWorker(company: Owner, me: string, worker: unknown): Promise<Done> {
  if (!UUID.test(String(worker))) return { error: WORDS.worker_not_found };
  try {
    await withTenant(company.tenant, async (db) => {
      const found = await db.query(
        "select id from core.evidence_objects where subject_type = 'worker' and subject_ref = $1 and evidence_type in ('inspection','physical_measurement') and state = 'ACCEPTED' and submitted_by <> $2::uuid order by event_at desc limit 1", [String(worker), me]);
      if (!found.rows[0]) throw new Error("worker_evidence_required: none accepted");
      await db.query("select core.verify_worker($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [company.tenant, me, String(worker), String(found.rows[0].id), "payroll-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function endWorker(company: Owner, me: string, worker: unknown): Promise<Done> {
  if (!UUID.test(String(worker))) return { error: WORDS.worker_not_found };
  return call(company, "select core.end_worker($1::uuid,$2::uuid,$3::uuid,$4)", [company.tenant, me, String(worker), "payroll-screen"]);
}

export async function requestPayChange(company: Owner, me: string, worker: unknown, naira: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(worker))) return { error: WORDS.worker_not_found };
  const pay = parseNaira(naira);
  if (pay === null || pay < 1) return { error: WORDS.amount_invalid };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.request_pay_change($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5,$6)", [company.tenant, me, String(worker), pay, why, "payroll-screen"]);
}

export async function decidePayChange(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.pay_change_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_pay_change($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why, "payroll-screen"]);
}

export async function prepare(company: Owner, me: string, month: unknown): Promise<Done> {
  const m = text(month, 7);
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(m)) return { error: WORDS.month_invalid };
  return call(company, "select core.prepare_payroll($1::uuid,$2::uuid,$3,$4)", [company.tenant, me, m, "payroll-screen"]);
}

export async function decideRun(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.run_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (decision === "reject" && why.length < 5) return { error: "Say why, in at least 5 characters." };
  return call(company, "select core.decide_payroll($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why || null, "payroll-screen"], { actor: me, type: "payroll_run", ref: String(id) });
}
