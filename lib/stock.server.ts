// Stock control in `core`: items, goods received from deliveries, issues that need three different people, and counts with evidence.
// The database enforces every rule and every difference of person. This module checks the input, uses the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  item_not_found: "That item was not found.",
  not_your_request: "Only the person who asked for the stock can name its project.",
  already_tagged: "This request already names a project.",
  project_not_found: "That project was not found.",
  project_not_active: "That project is not active.",
  not_in_stock: "That delivery is not on the shelf record yet.",
  no_matched_invoice: "The goods can be valued once a naira invoice for the order has matched.",
  already_valued: "That delivery already has a cost.",
  "stock.value": "Your seat cannot value goods.",
  delivery_not_received: "Only goods already received into the store can be put on the shelf record.",
  already_in_stock: "This delivery is already on the shelf record.",
  quantity_invalid: "Write the quantity as a whole number above zero.",
  purpose_required: "Say what it is for, in at least 5 characters.",
  reason_required: "Say why. Approvals need at least 5 characters, count adjustments at least 10.",
  issue_not_found: "That request was not found.",
  issue_out_of_order: "That request is at a different step now.",
  certificate_required: "This item needs mill certificates covering the full quantity before it is handed out. Attach them on the Material certificates screen.",
  insufficient_stock: "There is not enough in stock for that.",
  count_evidence_required: "Upload physical evidence of the count for this item first, and have it accepted.",
  count_not_found: "That count was not found.",
  count_out_of_order: "That count was already decided.",
  count_stale: "Stock moved after this count. Count again.",
  "23505": "That already exists.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Item = { id: string; name: string; unit: string; balance: number; unitCostMinor: number | null };
export type Doc = { id: string; state: string; by: string; mine: boolean };
export type ToValue = { delivery: string; item: string; quantity: number; ready: boolean; mine: boolean };
export type Issue = { id: string; item: string; quantity: number; purpose: string; state: string; by: string; mine: boolean; approvedByMe: boolean; project: string | null };
export type ActiveProject = { id: string; code: string; name: string };
export type Count = { id: string; item: string; itemId: string; counted: number; system: number; state: string; by: string; mine: boolean; reason: string | null; evidenceByMe: boolean };
export type Receivable = { delivery: string; description: string; quantity: number };

export async function overview(company: Owner, me: string): Promise<{ items: Item[]; issues: Issue[]; counts: Count[]; receivable: Receivable[]; docs: Record<string, Doc[]>; projects: ActiveProject[]; toValue: ToValue[] }> {
  return withTenant(company.tenant, async (db) => {
    const items = await db.query(
      `select i.id, i.name, i.unit, coalesce((select sum(m.quantity) from core.stock_moves m where m.item_id = i.id), 0) as balance, core.stock_unit_cost(i.tenant_id, i.id) as unit_cost from core.stock_items i order by lower(i.name)`, []);
    const tv = await db.query(
      `select substring(s.ref from 10) as delivery, i.name, s.quantity, s.posted_by,
              exists (select 1 from core.invoices v join core.inventory_movements m on m.order_id = v.order_id where m.delivery_id::text = substring(s.ref from 10) and v.state = 'MATCHED' and v.currency = 'NGN') as ready
         from core.stock_moves s join core.stock_items i on i.id = s.item_id
        where s.kind = 'receipt' and s.ref like 'delivery:%' and not exists (select 1 from core.stock_valuations w where w.delivery_id::text = substring(s.ref from 10)) order by s.posted_at desc limit 30`, []);
    const issues = await db.query(
      `select s.id, s.quantity, s.purpose, s.state, s.requested_by, s.approved_by, i.name, p.display_name, pr.code as project_code
         from core.stock_issues s join core.stock_items i on i.id = s.item_id join core.identities p on p.id = s.requested_by left join core.projects pr on pr.id = s.project_id order by s.created_at desc limit 50`, []);
    const act = await db.query(`select id, code, name from core.projects where state = 'ACTIVE' order by lower(code)`, []);
    const counts = await db.query(
      `select c.id, c.item_id, c.counted_qty, c.system_qty, c.state, c.counted_by, c.decision_reason, e.submitted_by as evidence_by, i.name, p.display_name
         from core.stock_counts c join core.stock_items i on i.id = c.item_id join core.identities p on p.id = c.counted_by join core.evidence_objects e on e.id = c.evidence_id order by c.created_at desc limit 50`, []);
    const rec = await db.query(
      `select m.delivery_id, m.quantity, r.description from core.inventory_movements m join core.purchase_orders o on o.id = m.order_id join core.requisitions r on r.id = o.requisition_id
        where not exists (select 1 from core.stock_moves s where s.ref = 'delivery:' || m.delivery_id::text) order by m.posted_at desc`, []);
    const ev = await db.query(
      `select e.id, e.subject_ref, e.state, e.submitted_by, p.display_name from core.evidence_objects e join core.identities p on p.id = e.submitted_by
        where e.subject_type = 'stock_item' and e.evidence_type in ('physical_measurement', 'inspection') order by e.event_at`, []);
    const docs: Record<string, Doc[]> = {};
    for (const x of ev.rows) (docs[String(x.subject_ref)] ??= []).push({ id: String(x.id), state: String(x.state), by: String(x.display_name), mine: String(x.submitted_by) === me });
    return {
      items: items.rows.map((x) => ({ id: String(x.id), name: String(x.name), unit: String(x.unit), balance: Number(x.balance), unitCostMinor: x.unit_cost === null ? null : Number(x.unit_cost) })),
      toValue: tv.rows.map((x) => ({ delivery: String(x.delivery), item: String(x.name), quantity: Number(x.quantity), ready: Boolean(x.ready), mine: String(x.posted_by) === me })),
      issues: issues.rows.map((x) => ({ id: String(x.id), item: String(x.name), quantity: Number(x.quantity), purpose: String(x.purpose), state: String(x.state), by: String(x.display_name), mine: String(x.requested_by) === me, approvedByMe: String(x.approved_by ?? "") === me, project: x.project_code ? String(x.project_code) : null })),
      projects: act.rows.map((x) => ({ id: String(x.id), code: String(x.code), name: String(x.name) })),
      counts: counts.rows.map((x) => ({ id: String(x.id), item: String(x.name), itemId: String(x.item_id), counted: Number(x.counted_qty), system: Number(x.system_qty), state: String(x.state), by: String(x.display_name), mine: String(x.counted_by) === me, reason: x.decision_reason ? String(x.decision_reason) : null, evidenceByMe: String(x.evidence_by) === me })),
      receivable: rec.rows.map((x) => ({ delivery: String(x.delivery_id), description: String(x.description), quantity: Number(x.quantity) })),
      docs,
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

const whole = (value: unknown, min: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= 1_000_000 ? n : null;
};

export async function createItem(company: Owner, me: string, name: unknown, unit: unknown): Promise<Done> {
  const n = text(name, 80);
  const u = text(unit, 20);
  if (n.length < 2) return { error: "Write the item name, at least 2 characters." };
  if (u.length < 1) return { error: "Write the unit, for example pieces, litres, bags." };
  return call(company, "select core.create_stock_item($1::uuid,$2::uuid,$3,$4,$5) as id", [company.tenant, me, n, u, "stock-screen"]);
}

export async function receiveDelivery(company: Owner, me: string, delivery: unknown, item: unknown): Promise<Done> {
  if (!UUID.test(String(delivery)) || !UUID.test(String(item))) return { error: "Choose the delivery and the item." };
  return call(company, "select core.stock_receipt_from_delivery($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5) as id", [company.tenant, me, String(delivery), String(item), "stock-screen"]);
}

export async function requestIssue(company: Owner, me: string, item: unknown, qty: unknown, purpose: unknown): Promise<Done> {
  if (!UUID.test(String(item))) return { error: WORDS.item_not_found };
  const n = whole(qty, 1);
  if (n === null) return { error: WORDS.quantity_invalid };
  const why = text(purpose, 200);
  if (why.length < 5) return { error: WORDS.purpose_required };
  return call(company, "select core.request_stock_issue($1::uuid,$2::uuid,$3::uuid,$4::int,$5,$6) as id", [company.tenant, me, String(item), n, why, "stock-screen"]);
}

export async function decideIssue(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.issue_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 5) return { error: WORDS.reason_required };
  return call(company, "select core.decide_stock_issue($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) as id", [company.tenant, me, String(id), decision, why, "stock-screen"]);
}

export async function issue(company: Owner, me: string, id: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.issue_not_found };
  return call(company, "select core.issue_stock($1::uuid,$2::uuid,$3::uuid,$4) as id", [company.tenant, me, String(id), "stock-screen"]);
}

/** Uses the newest accepted count evidence for this item. */
export async function recordCount(company: Owner, me: string, item: unknown, counted: unknown): Promise<Done> {
  if (!UUID.test(String(item))) return { error: WORDS.item_not_found };
  const n = whole(counted, 0);
  if (n === null) return { error: "Write the counted quantity as a whole number." };
  try {
    const id = await withTenant(company.tenant, async (db) => {
      const found = await db.query(
        "select id from core.evidence_objects where subject_type = 'stock_item' and subject_ref = $1 and evidence_type in ('physical_measurement','inspection') and state = 'ACCEPTED' and submitted_by <> $2::uuid order by event_at desc limit 1", [String(item), me]);
      if (!found.rows[0]) throw new Error("count_evidence_required: none accepted");
      return (await db.query("select core.record_stock_count($1::uuid,$2::uuid,$3::uuid,$4::int,$5::uuid,$6) as id", [company.tenant, me, String(item), n, String(found.rows[0].id), "stock-screen"])).rows[0]?.id;
    });
    return id ? { ok: true, id: String(id) } : { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function decideAdjustment(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.count_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: "Say why, in at least 10 characters." };
  return call(company, "select core.decide_count_adjustment($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) as id", [company.tenant, me, String(id), decision, why, "stock-screen"]);
}

export async function tagProject(company: Owner, me: string, issue: unknown, project: unknown): Promise<Done> {
  if (!UUID.test(String(issue))) return { error: WORDS.issue_not_found };
  if (!UUID.test(String(project))) return { error: WORDS.project_not_found };
  return call(company, "select core.tag_issue_project($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [company.tenant, me, String(issue), String(project), "stock-screen"]);
}

export async function valueDelivery(company: Owner, me: string, delivery: unknown): Promise<Done> {
  if (!UUID.test(String(delivery))) return { error: WORDS.not_in_stock };
  return call(company, "select core.value_receipt($1::uuid,$2::uuid,$3::uuid,$4) as unit", [company.tenant, me, String(delivery), "stock-screen"]);
}
