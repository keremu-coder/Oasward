// Projects in `core`: budgets approved by someone independent, and costs that enter only from real, bank-confirmed payments and approved payroll runs.
// The database enforces every rule and every difference of person. This module checks the input, uses the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { parseNaira } from "./purchasing.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  amount_invalid: "Write the amount in naira.",
  manager_invalid: "Choose an active person in this company as the manager.",
  code_used: "That project code is already used.",
  reason_required: "Say why, in at least 10 characters.",
  project_not_found: "That project was not found.",
  project_out_of_order: "That project was already decided.",
  project_not_active: "That project is not active.",
  change_not_found: "That budget change was not found.",
  change_out_of_order: "That budget change was already decided.",
  change_open: "A budget change for this project is already waiting.",
  below_spent: "The budget cannot be lower than what is already spent.",
  payment_not_found: "That payment was not found.",
  payment_not_confirmed: "Only a payment the bank has confirmed can be charged.",
  currency_not_supported: "Only naira payments can be charged to a project.",
  already_charged: "That is already charged to a project.",
  goods_in_stock: "These goods went on the shelf record. Charge the stock requests to the project instead, so the cost is not counted twice.",
  issue_not_found: "That stock request was not found.",
  issue_not_issued: "Only stock that was handed out can be charged.",
  wrong_project: "That stock request names a different project.",
  item_not_valued: "This item has no cost yet. Value a received delivery first.",
  over_budget: "That would take the project above its budget. Ask for a budget increase first.",
  run_not_found: "That payroll run was not found.",
  run_not_approved: "Only an approved payroll run can be charged.",
  run_overallocated: "That is more than what is left of this payroll run.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Project = {
  id: string; code: string; name: string; budgetMinor: number; spentMinor: number; manager: string; state: string; proposer: string; mineProposed: boolean; iAmManager: boolean;
  reason: string | null; change: { id: string; to: number; reason: string; mine: boolean } | null;
};
export type Payment = { id: string; amountMinor: number; supplier: string; state: string; by: string; mine: boolean };
export type Run = { id: string; month: string; leftMinor: number; mine: boolean };
export type Person = { id: string; name: string; role: string };
export type StockCharge = { issue: string; project: string; item: string; quantity: number; unitCostMinor: number | null; mine: boolean };
export type Flag = { kind: string; project: string | null; detail: string };

export async function overview(company: Owner, me: string, canWatch: boolean): Promise<{ projects: Project[]; payments: Payment[]; runs: Run[]; people: Person[]; flags: Flag[]; stock: StockCharge[] }> {
  return withTenant(company.tenant, async (db) => {
    const p = await db.query(
      `select p.id, p.code, p.name, p.budget_minor, p.manager, p.state, p.proposed_by, p.decision_reason, m.display_name as manager_name, q.display_name as proposer,
              coalesce((select sum(c.amount_minor) from core.project_costs c where c.project_id = p.id), 0) as spent
         from core.projects p join core.identities m on m.id = p.manager join core.identities q on q.id = p.proposed_by order by p.state = 'CLOSED', p.state = 'REJECTED', lower(p.code)`, []);
    const c = await db.query(`select id, project_id, new_budget_minor, reason, requested_by from core.project_budget_changes where state = 'REQUESTED'`, []);
    const y = await db.query(
      `select y.id, y.amount_minor, y.state, y.requested_by, s.name, i.display_name from core.payments y join core.suppliers s on s.id = y.supplier_id join core.identities i on i.id = y.requested_by
        where y.state in ('CONFIRMED', 'RECONCILED') and y.currency = 'NGN' and not core.payment_went_to_stock(y.tenant_id, y.id) and not exists (select 1 from core.project_costs k where k.source = 'payment' and k.source_id = y.id) order by y.created_at desc limit 40`, []);
    const r = await db.query(
      `select r.id, r.month, r.total_minor, r.prepared_by, r.total_minor - coalesce((select sum(k.amount_minor) from core.project_costs k where k.source = 'payroll' and k.source_id = r.id), 0) as left_minor
         from core.payroll_runs r where r.state = 'APPROVED' order by r.month desc limit 12`, []);
    const st = await db.query(
      `select s.id, s.project_id, s.quantity, s.requested_by, s.issued_by, i.name, core.stock_unit_cost(s.tenant_id, s.item_id) as unit
         from core.stock_issues s join core.stock_items i on i.id = s.item_id
        where s.state = 'ISSUED' and s.project_id is not null and not exists (select 1 from core.project_costs k where k.source = 'stock' and k.source_id = s.id) order by s.created_at desc limit 60`, []);
    const m = await db.query(`select i.id, i.display_name, m.role from core.memberships m join core.identities i on i.id = m.identity_id where m.status = 'active' and m.role <> 'system' order by i.display_name`, []);
    let flags: Flag[] = [];
    if (canWatch) {
      const f = await db.query("select kind, project_id, detail from core.project_flags($1::uuid,$2::uuid)", [company.tenant, me]);
      flags = f.rows.map((x) => ({ kind: String(x.kind), project: x.project_id ? String(p.rows.find((z) => String(z.id) === String(x.project_id))?.code ?? "") || null : null, detail: String(x.detail) }));
    }
    // Budgets, spend, unallocated payments, payroll and stock charges are money information. Seats without the watch permission see only the projects they proposed or manage.
    const rows = canWatch ? p.rows : p.rows.filter((x) => String(x.manager) === me || String(x.proposed_by) === me);
    return {
      projects: rows.map((x) => {
        const change = c.rows.find((z) => String(z.project_id) === String(x.id));
        return {
          id: String(x.id), code: String(x.code), name: String(x.name), budgetMinor: Number(x.budget_minor), spentMinor: Number(x.spent), manager: String(x.manager_name), state: String(x.state),
          proposer: String(x.proposer), mineProposed: String(x.proposed_by) === me, iAmManager: String(x.manager) === me, reason: x.decision_reason ? String(x.decision_reason) : null,
          change: change ? { id: String(change.id), to: Number(change.new_budget_minor), reason: String(change.reason), mine: String(change.requested_by) === me } : null,
        };
      }),
      payments: (canWatch ? y.rows : []).map((x) => ({ id: String(x.id), amountMinor: Number(x.amount_minor), supplier: String(x.name), state: String(x.state), by: String(x.display_name), mine: String(x.requested_by) === me })),
      runs: (canWatch ? r.rows : []).filter((x) => Number(x.left_minor) > 0).map((x) => ({ id: String(x.id), month: String(x.month), leftMinor: Number(x.left_minor), mine: String(x.prepared_by) === me })),
      people: m.rows.map((x) => ({ id: String(x.id), name: String(x.display_name), role: String(x.role) })),
      flags,
      stock: (canWatch ? st.rows : []).map((x) => ({ issue: String(x.id), project: String(x.project_id), item: String(x.name), quantity: Number(x.quantity), unitCostMinor: x.unit === null ? null : Number(x.unit), mine: [String(x.requested_by), String(x.issued_by ?? "")].includes(me) })),
    };
  });
}

type Done = { ok: true } | { error: string };

async function call(company: Owner, sql: string, values: unknown[]): Promise<Done> {
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query(sql, values);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function propose(company: Owner, me: string, input: { code: unknown; name: unknown; naira: unknown; manager: unknown }): Promise<Done> {
  const code = text(input.code, 20);
  const name = text(input.name, 80);
  if (code.length < 2) return { error: "Write the project code, at least 2 characters." };
  if (name.length < 3) return { error: "Write the project name." };
  if (!UUID.test(String(input.manager))) return { error: WORDS.manager_invalid };
  const budget = parseNaira(input.naira);
  if (budget === null) return { error: WORDS.amount_invalid };
  return call(company, "select core.propose_project($1::uuid,$2::uuid,$3,$4,$5::bigint,$6::uuid,$7)", [company.tenant, me, code, name, budget, String(input.manager), "projects-screen"]);
}

export async function decide(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.project_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_project($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why, "projects-screen"]);
}

export async function requestChange(company: Owner, me: string, project: unknown, naira: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(project))) return { error: WORDS.project_not_found };
  const budget = parseNaira(naira);
  if (budget === null) return { error: WORDS.amount_invalid };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.request_budget_change($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5,$6)", [company.tenant, me, String(project), budget, why, "projects-screen"]);
}

export async function decideChange(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.change_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_budget_change($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why, "projects-screen"]);
}

export async function chargePayment(company: Owner, me: string, project: unknown, payment: unknown): Promise<Done> {
  if (!UUID.test(String(project))) return { error: WORDS.project_not_found };
  if (!UUID.test(String(payment))) return { error: WORDS.payment_not_found };
  return call(company, "select core.charge_payment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [company.tenant, me, String(project), String(payment), "projects-screen"]);
}

export async function chargePayroll(company: Owner, me: string, project: unknown, run: unknown, naira: unknown): Promise<Done> {
  if (!UUID.test(String(project))) return { error: WORDS.project_not_found };
  if (!UUID.test(String(run))) return { error: WORDS.run_not_found };
  const amount = parseNaira(naira);
  if (amount === null) return { error: WORDS.amount_invalid };
  return call(company, "select core.charge_payroll($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6)", [company.tenant, me, String(project), String(run), amount, "projects-screen"]);
}

export async function close(company: Owner, me: string, project: unknown): Promise<Done> {
  if (!UUID.test(String(project))) return { error: WORDS.project_not_found };
  return call(company, "select core.close_project($1::uuid,$2::uuid,$3::uuid,$4)", [company.tenant, me, String(project), "projects-screen"]);
}

export async function chargeStock(company: Owner, me: string, project: unknown, issue: unknown): Promise<Done> {
  if (!UUID.test(String(project))) return { error: WORDS.project_not_found };
  if (!UUID.test(String(issue))) return { error: WORDS.issue_not_found };
  return call(company, "select core.charge_issue($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [company.tenant, me, String(project), String(issue), "projects-screen"]);
}
