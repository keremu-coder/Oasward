// Trips in `core`: goods on the road with four different people (planner, loader, driver, receiver) and a seal number that must match.
// The database enforces every rule and every difference of person. This module checks the input, uses the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step. Planner, loader, driver and receiver are four different people.",
  asset_not_found: "That vehicle was not found.",
  asset_not_in_use: "That vehicle is not in use any more.",
  vehicle_busy: "That vehicle is already on an open trip.",
  quantity_invalid: "Write the quantity as a whole number above zero (zero is allowed only when receiving).",
  seal_required: "Write the seal number, at least 3 characters.",
  seal_mismatch: "The seal number you wrote is not the one on the load.",
  seal_answer_required: "Say whether the seal was intact.",
  not_driver: "Only the driver accepts the load.",
  trip_not_found: "That trip was not found.",
  trip_out_of_order: "That trip is at a different step now.",
  issue_not_found: "That stock request was not found.",
  issue_not_issued: "Only stock that was handed out of the store can go on a trip.",
  already_on_trip: "That stock is already on a trip.",
  load_differs_from_issue: "This trip carries stock handed out for a set quantity. Load exactly that many.",
  discrepancy_reason_required: "The quantity or the seal is not as loaded. Write why, in at least 10 characters.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Trip = {
  id: string; tag: string; origin: string; destination: string; cargo: string; plannedQty: number; state: string;
  planner: string; driver: string; iAmDriver: boolean; loader: string | null; loadedQty: number | null; seal: string | null; startedAt: string | null;
  receiver: string | null; receivedQty: number | null; sealIntact: boolean | null; reason: string | null;
};
export type StockToSend = { issue: string; item: string; quantity: number; project: string | null; mine: boolean };
export type Vehicle = { id: string; tag: string; description: string; holder: string };
export type Flag = { kind: string; tripId: string; detail: string };

export async function overview(company: Owner, me: string, canWatch: boolean): Promise<{ trips: Trip[]; vehicles: Vehicle[]; flags: Flag[]; stock: StockToSend[] }> {
  return withTenant(company.tenant, async (db) => {
    const t = await db.query(
      `select t.id, t.origin, t.destination, t.cargo, t.planned_qty, t.state, t.driver, t.loaded_qty, t.seal, t.started_at, t.received_qty, t.seal_intact, t.discrepancy_reason,
              a.tag, pl.display_name as planner, dr.display_name as driver_name, lo.display_name as loader, rc.display_name as receiver
         from core.trips t join core.assets a on a.id = t.asset_id join core.identities pl on pl.id = t.planned_by join core.identities dr on dr.id = t.driver
         left join core.identities lo on lo.id = t.loaded_by left join core.identities rc on rc.id = t.received_by
        order by t.state = 'DELIVERED', t.created_at desc limit 60`, []);
    const v = await db.query(
      `select a.id, a.tag, a.description, i.display_name from core.assets a join core.identities i on i.id = a.custodian
        where a.state = 'IN_USE' and a.category = 'vehicle' and not exists (select 1 from core.trips t where t.asset_id = a.id and t.state <> 'DELIVERED') order by lower(a.tag)`, []);
    const st = await db.query(
      `select s.id, s.quantity, s.issued_by, i.name, pr.code from core.stock_issues s join core.stock_items i on i.id = s.item_id left join core.projects pr on pr.id = s.project_id
        where s.state = 'ISSUED' and not exists (select 1 from core.trips t where t.stock_issue_id = s.id) order by s.created_at desc limit 30`, []);
    let flags: Flag[] = [];
    if (canWatch) {
      const f = await db.query("select kind, trip_id, detail from core.trip_flags($1::uuid,$2::uuid)", [company.tenant, me]);
      flags = f.rows.map((x) => ({ kind: String(x.kind), tripId: String(x.trip_id), detail: String(x.detail) }));
    }
    return {
      trips: t.rows.map((x) => ({
        id: String(x.id), tag: String(x.tag), origin: String(x.origin), destination: String(x.destination), cargo: String(x.cargo), plannedQty: Number(x.planned_qty), state: String(x.state),
        planner: String(x.planner), driver: String(x.driver_name), iAmDriver: String(x.driver) === me, loader: x.loader ? String(x.loader) : null,
        loadedQty: x.loaded_qty === null || x.loaded_qty === undefined ? null : Number(x.loaded_qty), seal: x.seal ? String(x.seal) : null,
        startedAt: x.started_at ? new Date(String(x.started_at)).toISOString().slice(0, 16).replace("T", " ") : null,
        receiver: x.receiver ? String(x.receiver) : null, receivedQty: x.received_qty === null || x.received_qty === undefined ? null : Number(x.received_qty),
        sealIntact: x.seal_intact === null || x.seal_intact === undefined ? null : Boolean(x.seal_intact), reason: x.discrepancy_reason ? String(x.discrepancy_reason) : null,
      })),
      vehicles: v.rows.map((x) => ({ id: String(x.id), tag: String(x.tag), description: String(x.description), holder: String(x.display_name) })),
      stock: st.rows.map((x) => ({ issue: String(x.id), item: String(x.name), quantity: Number(x.quantity), project: x.code ? String(x.code) : null, mine: String(x.issued_by ?? "") === me })),
      flags,
    };
  });
}

type Done = { ok: true } | { error: string };
const whole = (value: unknown, min: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= 1_000_000 ? n : null;
};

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

export async function planTrip(company: Owner, me: string, input: { asset: unknown; origin: unknown; destination: unknown; cargo: unknown; qty: unknown }): Promise<Done> {
  if (!UUID.test(String(input.asset))) return { error: WORDS.asset_not_found };
  const origin = text(input.origin, 80);
  const destination = text(input.destination, 80);
  const cargo = text(input.cargo, 120);
  if (origin.length < 2 || destination.length < 2) return { error: "Write where it starts and where it goes." };
  if (cargo.length < 3) return { error: "Describe what is being carried." };
  const qty = whole(input.qty, 1);
  if (qty === null) return { error: WORDS.quantity_invalid };
  return call(company, "select core.plan_trip($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::int,$8)", [company.tenant, me, String(input.asset), origin, destination, cargo, qty, "trips-screen"]);
}

export async function loadTrip(company: Owner, me: string, trip: unknown, qty: unknown, seal: unknown): Promise<Done> {
  if (!UUID.test(String(trip))) return { error: WORDS.trip_not_found };
  const n = whole(qty, 1);
  if (n === null) return { error: WORDS.quantity_invalid };
  const s = text(seal, 40);
  if (s.length < 3) return { error: WORDS.seal_required };
  return call(company, "select core.load_trip($1::uuid,$2::uuid,$3::uuid,$4::int,$5,$6)", [company.tenant, me, String(trip), n, s, "trips-screen"]);
}

export async function startTrip(company: Owner, me: string, trip: unknown, seal: unknown): Promise<Done> {
  if (!UUID.test(String(trip))) return { error: WORDS.trip_not_found };
  const s = text(seal, 40);
  if (s.length < 3) return { error: WORDS.seal_required };
  return call(company, "select core.start_trip($1::uuid,$2::uuid,$3::uuid,$4,$5)", [company.tenant, me, String(trip), s, "trips-screen"]);
}

export async function deliverTrip(company: Owner, me: string, trip: unknown, qty: unknown, sealIntact: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(trip))) return { error: WORDS.trip_not_found };
  const n = whole(qty, 0);
  if (n === null) return { error: "Write the quantity received as a whole number." };
  if (sealIntact !== true && sealIntact !== false) return { error: WORDS.seal_answer_required };
  return call(company, "select core.deliver_trip($1::uuid,$2::uuid,$3::uuid,$4::int,$5::boolean,$6,$7)", [company.tenant, me, String(trip), n, sealIntact, text(reason, 300) || null, "trips-screen"]);
}

export async function planStockTrip(company: Owner, me: string, input: { asset: unknown; origin: unknown; destination: unknown; issue: unknown }): Promise<Done> {
  if (!UUID.test(String(input.asset))) return { error: WORDS.asset_not_found };
  if (!UUID.test(String(input.issue))) return { error: WORDS.issue_not_found };
  const origin = text(input.origin, 80);
  const destination = text(input.destination, 80);
  if (origin.length < 2 || destination.length < 2) return { error: "Write where it starts and where it goes." };
  return call(company, "select core.plan_stock_trip($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid,$7)", [company.tenant, me, String(input.asset), origin, destination, String(input.issue), "trips-screen"]);
}
