// Mill certificates for steel and pipe: a certificate (heat number) is recorded against a delivery already on the shelf record, and attached to the stock
// that is handed out. A certificate-required item is not handed out until its certificates cover the whole quantity, and one certificate can never back more
// material than it covered. The database enforces all of it; this module checks the input and says why in plain words.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const whole = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 1_000_000 ? n : null;
};

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  item_not_found: "That item was not found.",
  not_on_shelf: "That delivery is not on the shelf record for this item yet.",
  certificate_details_required: "Write the certificate number and the heat number (at least 2 characters each).",
  quantity_invalid: "Write the quantity as a whole number above zero.",
  certificate_evidence_required: "Upload the certificate document for this delivery, and have a different person accept it, first.",
  certificates_exceed_delivery: "The certificates would cover more than was received on this delivery.",
  certificate_already_recorded: "That certificate number is already on record.",
  certificate_not_found: "That certificate was not found.",
  issue_not_found: "That request was not found.",
  issue_out_of_order: "Certificates are attached while the request is approved and not yet handed out.",
  wrong_material: "That certificate is for a different item.",
  more_than_issued: "That is more than this request is for.",
  certificate_exceeded: "That certificate does not have that much left.",
  already_attached: "That certificate is already attached to this request.",
  certificate_required: "This item needs mill certificates covering the full quantity before it is handed out.",
  "23505": "That already exists.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type ItemFlag = { id: string; name: string; unit: string; required: boolean };
export type OnShelf = { delivery: string; itemId: string; item: string; description: string; received: number; covered: number; docs: { id: string; state: string; by: string; mine: boolean }[] };
export type Cert = { id: string; item: string; itemId: string; certNo: string; heatNo: string; mill: string; quantity: number; used: number; deliveryDesc: string };
export type Waiting = { id: string; item: string; itemId: string; quantity: number; attached: number; required: boolean; purpose: string; mine: boolean; approvedByMe: boolean; project: string | null };

export async function overview(company: Owner, me: string): Promise<{ items: ItemFlag[]; onShelf: OnShelf[]; certs: Cert[]; waiting: Waiting[] }> {
  return withTenant(company.tenant, async (db) => {
    const items = await db.query("select id, name, unit, certificate_required from core.stock_items order by lower(name)", []);
    const shelf = await db.query(
      `select substring(s.ref from 10) as delivery, s.item_id, i.name, s.quantity, r.description,
              coalesce((select sum(c.quantity) from core.material_certificates c where c.delivery_id::text = substring(s.ref from 10)), 0) as covered
         from core.stock_moves s join core.stock_items i on i.id = s.item_id
         join core.inventory_movements m on m.delivery_id::text = substring(s.ref from 10)
         join core.purchase_orders o on o.id = m.order_id join core.requisitions r on r.id = o.requisition_id
        where s.kind = 'receipt' and s.ref like 'delivery:%' and i.certificate_required order by s.posted_at desc limit 40`, []);
    const ev = await db.query(
      `select e.id, e.subject_ref, e.state, e.submitted_by, p.display_name from core.evidence_objects e join core.identities p on p.id = e.submitted_by
        where e.subject_type = 'delivery' and e.evidence_type = 'external_document' order by e.event_at`, []);
    const certs = await db.query(
      `select c.id, c.item_id, i.name, c.cert_no, c.heat_no, c.mill, c.quantity, r.description,
              coalesce((select sum(x.quantity) from core.issue_certificates x where x.certificate_id = c.id), 0) as used
         from core.material_certificates c join core.stock_items i on i.id = c.item_id
         join core.purchase_orders o on o.id = (select order_id from core.deliveries d where d.id = c.delivery_id) join core.requisitions r on r.id = o.requisition_id
        order by c.recorded_at desc limit 60`, []);
    const waiting = await db.query(
      `select s.id, s.item_id, i.name, s.quantity, s.purpose, i.certificate_required, s.requested_by, s.approved_by, pr.code,
              coalesce((select sum(x.quantity) from core.issue_certificates x where x.issue_id = s.id), 0) as attached
         from core.stock_issues s join core.stock_items i on i.id = s.item_id left join core.projects pr on pr.id = s.project_id
        where s.state = 'APPROVED' order by s.created_at desc limit 40`, []);
    const docs = new Map<string, OnShelf["docs"]>();
    for (const x of ev.rows) {
      const list = docs.get(String(x.subject_ref)) ?? [];
      list.push({ id: String(x.id), state: String(x.state), by: String(x.display_name), mine: String(x.submitted_by) === me });
      docs.set(String(x.subject_ref), list);
    }
    return {
      items: items.rows.map((x) => ({ id: String(x.id), name: String(x.name), unit: String(x.unit), required: Boolean(x.certificate_required) })),
      onShelf: shelf.rows.map((x) => ({ delivery: String(x.delivery), itemId: String(x.item_id), item: String(x.name), description: String(x.description), received: Number(x.quantity), covered: Number(x.covered), docs: docs.get(String(x.delivery)) ?? [] })),
      certs: certs.rows.map((x) => ({ id: String(x.id), item: String(x.name), itemId: String(x.item_id), certNo: String(x.cert_no), heatNo: String(x.heat_no), mill: String(x.mill), quantity: Number(x.quantity), used: Number(x.used), deliveryDesc: String(x.description) })),
      waiting: waiting.rows.map((x) => ({ id: String(x.id), item: String(x.name), itemId: String(x.item_id), quantity: Number(x.quantity), attached: Number(x.attached), required: Boolean(x.certificate_required), purpose: String(x.purpose), mine: String(x.requested_by) === me, approvedByMe: String(x.approved_by ?? "") === me, project: x.code ? String(x.code) : null })),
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

export async function setRequired(company: Owner, me: string, item: unknown, required: unknown): Promise<Done> {
  if (!UUID.test(String(item)) || typeof required !== "boolean") return { error: WORDS.item_not_found };
  return call(company, "select core.set_certificate_required($1::uuid,$2::uuid,$3::uuid,$4::boolean,$5)", [company.tenant, me, String(item), required, "certificates-screen"]);
}

export async function recordCertificate(company: Owner, me: string, input: { delivery: unknown; certNo: unknown; heatNo: unknown; mill: unknown; quantity: unknown }): Promise<Done> {
  if (!UUID.test(String(input.delivery))) return { error: WORDS.not_on_shelf };
  const certNo = text(input.certNo, 60), heatNo = text(input.heatNo, 60), mill = text(input.mill, 80);
  const quantity = whole(input.quantity);
  if (certNo.length < 2 || heatNo.length < 2) return { error: WORDS.certificate_details_required };
  if (quantity === null) return { error: WORDS.quantity_invalid };
  try {
    await withTenant(company.tenant, async (db) => {
      const move = await db.query("select item_id from core.stock_moves where kind = 'receipt' and ref = $1", ["delivery:" + String(input.delivery)]);
      if (!move.rows[0]) throw new Error("not_on_shelf: none");
      const found = await db.query(
        "select id from core.evidence_objects where subject_type = 'delivery' and subject_ref = $1 and evidence_type = 'external_document' and state = 'ACCEPTED' and submitted_by <> $2::uuid order by event_at desc limit 1", [String(input.delivery), me]);
      if (!found.rows[0]) throw new Error("certificate_evidence_required: none accepted");
      await db.query("select core.record_material_certificate($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8::int,$9::uuid,$10)",
        [company.tenant, me, String(move.rows[0].item_id), String(input.delivery), certNo, heatNo, mill, quantity, String(found.rows[0].id), "certificates-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function attachCertificate(company: Owner, me: string, input: { issue: unknown; certificate: unknown; quantity: unknown }): Promise<Done> {
  if (!UUID.test(String(input.issue)) || !UUID.test(String(input.certificate))) return { error: WORDS.certificate_not_found };
  const quantity = whole(input.quantity);
  if (quantity === null) return { error: WORDS.quantity_invalid };
  return call(company, "select core.attach_issue_certificate($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::int,$6)", [company.tenant, me, String(input.issue), String(input.certificate), quantity, "certificates-screen"]);
}
