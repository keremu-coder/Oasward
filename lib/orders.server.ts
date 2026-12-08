// Purchase orders and their delivery in `core`: create an order from an approved request, approve it (a different person, with a size threshold),
// authorize the delivery, record the arrival at the gate, verify the quantity with accepted count evidence, and receive the goods into stock.
// The database enforces every rule and every difference of person. This module checks the input, uses the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { parseNaira } from "./purchasing.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  requisition_not_approved: "The request must be approved first.",
  supplier_not_verified: "That supplier is not verified yet.",
  bank_account_not_verified: "The supplier has no verified bank account yet.",
  conflict_declaration_required: "Declare your link to this supplier first, on the Suppliers screen.",
  conflict_of_interest: "You declared a link to this supplier, so someone else must do this.",
  quotations_required: "Three valid quotations are needed. If there are fewer, write why in at least 20 characters.",
  amount_above_quotation: "The order cannot be more than the quotation.",
  amount_above_requisition: "The order cannot be more than what was approved.",
  quotation_mismatch: "That quotation is not from this supplier for this request.",
  quotation_expired: "That quotation has expired.",
  no_exchange_rate: "This is in a foreign currency and there is no confirmed exchange rate from the last 14 days. Finance records one on the Exchange rates screen and another person confirms it.",
  senior_approval_required: "Orders of this size need the owner to approve.",
  budget_exceeded: "That is more than is left in the budget.",
  order_not_pending: "This order was already decided.",
  order_not_approved: "Only an approved order can be delivered.",
  order_not_found: "That order was not found.",
  delivery_out_of_order: "That step comes at a different point. Check where the delivery is.",
  delivery_in_progress: "Finish the open delivery before authorizing another one.",
  delivery_exceeds_order: "That is more units than are still outstanding on this order.",
  delivery_quantity_invalid: "A delivery cannot be larger than the whole order.",
  order_quantity_differs: "The whole-order quantity must match what was stated for the first delivery.",
  delivery_not_found: "That delivery was not found.",
  vehicle_required: "Write the vehicle number or waybill.",
  gate_photo_required: "Take a timestamped photo of the offloaded goods first, then record the arrival.",
  independent_evidence_required: "The count needs accepted evidence from someone else first (upload it, then a different person checks it).",
  discrepancy_reason_required: "The store count is different from the verified count. Write why, in at least 10 characters.",
  reason_required: "Say why, in at least 5 characters.",
  "23514": "Check the details and try again.",
  "23505": "That already exists.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Quotation = { id: string; supplierId: string; supplier: string; amountMinor: number; validUntil: string };
export type Ready = { id: string; description: string; amountMinor: number; quotations: Quotation[] };
export type DeliveryDoc = { id: string; state: string; by: string; mine: boolean };
export type Delivery = { id: string; state: string; expectedQty: number; expectedOn: string; vehicle: string | null; verifiedQty: number | null; receivedQty: number | null; docs: DeliveryDoc[] };
export type Order = { id: string; description: string; supplier: string; amountMinor: number; state: string; by: string; mine: boolean; reason: string | null; soleSource: string | null; delivery: Delivery | null; orderedQty: number | null; postedQty: number };

export async function overview(company: Owner, me: string): Promise<{ ready: Ready[]; orders: Order[] }> {
  return withTenant(company.tenant, async (db) => {
    const day = (v: unknown) => new Date(String(v)).toISOString().slice(0, 10);
    const r = await db.query(
      `select r.id, r.description, r.amount_minor from core.requisitions r
        where r.state = 'APPROVED' and not exists (select 1 from core.purchase_orders p where p.requisition_id = r.id) order by r.created_at`, []);
    const q = await db.query("select q.id, q.requisition_id, q.supplier_id, q.amount_minor, q.valid_until, s.name from core.quotations q join core.suppliers s on s.id = q.supplier_id order by q.created_at", []);
    const o = await db.query(
      `select p.id, p.state, p.amount_minor, p.created_by, p.decision_reason, p.sole_source_reason, p.ordered_qty,
              (select coalesce(sum(m.quantity), 0) from core.inventory_movements m where m.order_id = p.id) as posted, r.description, s.name as supplier, i.display_name
         from core.purchase_orders p join core.requisitions r on r.id = p.requisition_id join core.suppliers s on s.id = p.supplier_id join core.identities i on i.id = p.created_by order by p.created_at desc`, []);
    const d = await db.query("select id, order_id, state, expected_qty, expected_on, gate_vehicle, verified_qty, received_qty from core.deliveries order by created_at", []);
    const e = await db.query(
      `select e.id, e.subject_ref, e.state, e.submitted_by, i.display_name from core.evidence_objects e join core.identities i on i.id = e.submitted_by
        where e.subject_type = 'delivery' and e.evidence_type = 'physical_measurement' order by e.event_at`, []);
    return {
      ready: r.rows.map((x) => ({
        id: String(x.id), description: String(x.description), amountMinor: Number(x.amount_minor),
        quotations: q.rows.filter((y) => String(y.requisition_id) === String(x.id)).map((y) => ({ id: String(y.id), supplierId: String(y.supplier_id), supplier: String(y.name), amountMinor: Number(y.amount_minor), validUntil: day(y.valid_until) })),
      })),
      orders: o.rows.map((x) => {
        const mine_ = d.rows.filter((y) => String(y.order_id) === String(x.id));
        const del = mine_.find((y) => String(y.state) !== "RECEIVED") ?? mine_[mine_.length - 1];
        return {
          id: String(x.id), description: String(x.description), supplier: String(x.supplier), amountMinor: Number(x.amount_minor), state: String(x.state), by: String(x.display_name),
          mine: String(x.created_by) === me, reason: x.decision_reason ? String(x.decision_reason) : null, soleSource: x.sole_source_reason ? String(x.sole_source_reason) : null,
          orderedQty: x.ordered_qty === null || x.ordered_qty === undefined ? null : Number(x.ordered_qty), postedQty: Number(x.posted ?? 0),
          delivery: del ? {
            id: String(del.id), state: String(del.state), expectedQty: Number(del.expected_qty), expectedOn: day(del.expected_on), vehicle: del.gate_vehicle ? String(del.gate_vehicle) : null,
            verifiedQty: del.verified_qty === null || del.verified_qty === undefined ? null : Number(del.verified_qty), receivedQty: del.received_qty === null || del.received_qty === undefined ? null : Number(del.received_qty),
            docs: e.rows.filter((y) => String(y.subject_ref) === String(del.id)).map((y) => ({ id: String(y.id), state: String(y.state), by: String(y.display_name), mine: String(y.submitted_by) === me })),
          } : null,
        };
      }),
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

export async function createOrder(company: Owner, me: string, input: { requisition: unknown; supplier: unknown; quotation: unknown; naira: unknown; soleReason: unknown }): Promise<Done> {
  if (!UUID.test(String(input.requisition)) || !UUID.test(String(input.supplier))) return { error: "Choose the request and the supplier." };
  const quotation = input.quotation ? String(input.quotation) : null;
  if (quotation !== null && !UUID.test(quotation)) return { error: WORDS.quotation_mismatch };
  const minor = parseNaira(input.naira);
  if (minor === null) return { error: "Write the order amount in naira." };
  return call(company, "select core.create_purchase_order($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::bigint,$7,$8) as id",
    [company.tenant, me, String(input.requisition), String(input.supplier), quotation, minor, text(input.soleReason, 300) || null, "orders-screen"]);
}

export async function decideOrder(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.order_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 5) return { error: WORDS.reason_required };
  return call(company, "select core.decide_purchase_order($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) as id", [company.tenant, me, String(id), decision, why, "orders-screen"]);
}

export async function authorizeDelivery(company: Owner, me: string, input: { order: unknown; qty: unknown; orderQty?: unknown; expectedOn: unknown; carrier: unknown }, today = new Date().toISOString().slice(0, 10)): Promise<Done> {
  if (!UUID.test(String(input.order))) return { error: WORDS.order_not_found };
  const qty = Number(input.qty);
  if (!Number.isInteger(qty) || qty < 1 || qty > 1_000_000) return { error: "Write how many units are expected, as a whole number." };
  if (!DAY.test(String(input.expectedOn)) || String(input.expectedOn) < today) return { error: "Choose the expected delivery date, not in the past." };
  const orderQty = input.orderQty === undefined || input.orderQty === null || input.orderQty === "" ? qty : Number(input.orderQty);
  if (!Number.isInteger(orderQty) || orderQty < qty || orderQty > 1_000_000) return { error: "The units in the whole order cannot be fewer than the units in this delivery." };
  return call(company, "select core.authorize_delivery($1::uuid,$2::uuid,$3::uuid,$4::int,$5::int,$6::date,$7,$8) as id", [company.tenant, me, String(input.order), qty, orderQty, String(input.expectedOn), text(input.carrier, 80), "orders-screen"]);
}

/**
 * The gate person records the arrival with a timestamped photo of the offloaded goods, uploaded first as inspection evidence for this delivery.
 * The database refuses arrival without it (migration 057). Before 057 is applied the old call is used, so production keeps working.
 */
export async function gateEntry(company: Owner, me: string, delivery: unknown, vehicle: unknown, photo?: unknown): Promise<Done> {
  if (!UUID.test(String(delivery))) return { error: WORDS.delivery_not_found };
  const v = text(vehicle, 80);
  if (v.length < 3) return { error: WORDS.vehicle_required };
  // A timestamped photo of the offloaded goods is mandatory. The app enforces it even while the database still has the older function (before migration 057),
  // so a missing database upgrade can never turn the control off.
  const evidence = photo === undefined || photo === null || photo === "" ? null : String(photo);
  if (evidence === null || !UUID.test(evidence)) return { error: WORDS.gate_photo_required };
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query("savepoint gate_entry");
      try {
        await db.query("select core.record_gate_entry($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6)", [company.tenant, me, String(delivery), v, evidence, "orders-screen"]);
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code !== "42883") throw error;
        await db.query("rollback to savepoint gate_entry");
        // Older database: check the photo ourselves. It must be an inspection photo filed against this very delivery.
        const found = await db.query("select 1 from core.evidence_objects where id = $1::uuid and tenant_id = $2::uuid and subject_type = 'delivery' and subject_ref = $3 and evidence_type = 'inspection'", [evidence, company.tenant, String(delivery)]);
        if (found.rows.length === 0) throw new Error("gate_photo_required");
        await db.query("select core.record_gate_entry($1::uuid,$2::uuid,$3::uuid,$4,$5)", [company.tenant, me, String(delivery), v, "orders-screen"]);
      }
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/** Uses the count evidence that was accepted for this delivery. */
export async function verifyCount(company: Owner, me: string, delivery: unknown, qty: unknown): Promise<Done> {
  if (!UUID.test(String(delivery))) return { error: WORDS.delivery_not_found };
  const n = Number(qty);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) return { error: "Write the counted quantity as a whole number." };
  try {
    await withTenant(company.tenant, async (db) => {
      const found = await db.query("select id from core.evidence_objects where subject_type = 'delivery' and subject_ref = $1 and evidence_type = 'physical_measurement' and state = 'ACCEPTED' order by event_at desc limit 1", [String(delivery)]);
      if (!found.rows[0]) throw new Error("independent_evidence_required: none accepted");
      await db.query("select core.verify_quantity($1::uuid,$2::uuid,$3::uuid,$4::int,$5::uuid,$6)", [company.tenant, me, String(delivery), n, String(found.rows[0].id), "orders-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function receive(company: Owner, me: string, delivery: unknown, qty: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(delivery))) return { error: WORDS.delivery_not_found };
  const n = Number(qty);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) return { error: "Write the quantity you counted into the store, as a whole number." };
  return call(company, "select core.receive_goods($1::uuid,$2::uuid,$3::uuid,$4::int,$5,$6) as id", [company.tenant, me, String(delivery), n, text(reason, 300) || null, "orders-screen"]);
}
