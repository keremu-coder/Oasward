// Phases inside a project (engineering, procurement, fabrication, installation...) and the project manager's own view.
// The database enforces every rule: phase budgets never exceed the project budget, phases are approved by someone independent of the proposer and the manager,
// and a charged cost is tagged to one approved phase, once, by someone other than the person who charged it.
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
  code_used: "That phase code is already used in this project.",
  reason_required: "Say why, in at least 10 characters.",
  project_not_found: "That project was not found.",
  project_not_active: "That project is not active.",
  phases_exceed_budget: "The phases together would be more than the project budget.",
  phase_not_found: "That phase was not found.",
  phase_out_of_order: "That phase was already decided.",
  phase_not_approved: "That phase is not approved yet.",
  cost_not_found: "That cost was not found.",
  wrong_project: "That phase belongs to a different project.",
  already_tagged: "That cost already has a phase.",
  phase_over_budget: "That would take the phase above its budget.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Phase = { id: string; code: string; name: string; budgetMinor: number; spentMinor: number; state: string; proposer: string; mine: boolean; reason: string | null };
export type Cost = { id: string; source: string; amountMinor: number; at: string; mine: boolean; phase: string | null };
export type ProjectView = { id: string; code: string; name: string; budgetMinor: number; spentMinor: number; manager: string; iAmManager: boolean; state: string; phases: Phase[]; costs: Cost[] };

export async function overview(company: Owner, me: string, seesAll: boolean): Promise<{ projects: ProjectView[] }> {
  return withTenant(company.tenant, async (db) => {
    const mine = new Set((await db.query("select id from core.my_projects($1::uuid,$2::uuid)", [company.tenant, me])).rows.map((x) => String(x.id)));
    const p = await db.query(
      `select p.id, p.code, p.name, p.budget_minor, p.state, p.manager, m.display_name as manager_name,
              coalesce((select sum(c.amount_minor) from core.project_costs c where c.project_id = p.id), 0) as spent
         from core.projects p join core.identities m on m.id = p.manager where p.state = 'ACTIVE' order by lower(p.code)`, []);
    const ph = await db.query(
      `select f.id, f.project_id, f.code, f.name, f.budget_minor, f.state, f.proposed_by, f.decision_reason, q.display_name as proposer,
              coalesce((select sum(c.amount_minor) from core.cost_phase_tags t join core.project_costs c on c.id = t.cost_id where t.phase_id = f.id), 0) as spent
         from core.project_phases f join core.identities q on q.id = f.proposed_by order by f.created_at`, []);
    const co = await db.query(
      `select c.id, c.project_id, c.source, c.amount_minor, c.posted_at, c.posted_by, f.code as phase_code
         from core.project_costs c left join core.cost_phase_tags t on t.cost_id = c.id left join core.project_phases f on f.id = t.phase_id order by c.posted_at desc limit 300`, []);
    return {
      projects: p.rows.filter((x) => seesAll || mine.has(String(x.id))).map((x) => ({
        id: String(x.id), code: String(x.code), name: String(x.name), budgetMinor: Number(x.budget_minor), spentMinor: Number(x.spent), manager: String(x.manager_name),
        iAmManager: String(x.manager) === me, state: String(x.state),
        phases: ph.rows.filter((f) => String(f.project_id) === String(x.id)).map((f) => ({
          id: String(f.id), code: String(f.code), name: String(f.name), budgetMinor: Number(f.budget_minor), spentMinor: Number(f.spent), state: String(f.state),
          proposer: String(f.proposer), mine: String(f.proposed_by) === me, reason: f.decision_reason ? String(f.decision_reason) : null,
        })),
        costs: co.rows.filter((c) => String(c.project_id) === String(x.id)).map((c) => ({
          id: String(c.id), source: String(c.source), amountMinor: Number(c.amount_minor), at: new Date(String(c.posted_at)).toISOString(), mine: String(c.posted_by) === me, phase: c.phase_code ? String(c.phase_code) : null,
        })),
      })),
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

export async function proposePhase(company: Owner, me: string, input: { project: unknown; code: unknown; name: unknown; naira: unknown }): Promise<Done> {
  if (!UUID.test(String(input.project))) return { error: WORDS.project_not_found };
  const code = text(input.code, 20), name = text(input.name, 80);
  if (code.length < 2) return { error: "Write the phase code, at least 2 characters." };
  if (name.length < 3) return { error: "Write the phase name." };
  const budget = parseNaira(input.naira);
  if (budget === null) return { error: WORDS.amount_invalid };
  return call(company, "select core.propose_phase($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::bigint,$7)", [company.tenant, me, String(input.project), code, name, budget, "phases-screen"]);
}

export async function decidePhase(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.phase_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_phase($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), decision, why, "phases-screen"]);
}

export async function tagCost(company: Owner, me: string, cost: unknown, phase: unknown): Promise<Done> {
  if (!/^\d{1,15}$/.test(String(cost))) return { error: WORDS.cost_not_found };
  if (!UUID.test(String(phase))) return { error: WORDS.phase_not_found };
  return call(company, "select core.tag_cost_phase($1::uuid,$2::uuid,$3::bigint,$4::uuid,$5)", [company.tenant, me, String(cost), String(phase), "phases-screen"]);
}
