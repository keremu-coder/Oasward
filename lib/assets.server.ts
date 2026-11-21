// Assets in `core`: who holds each thing, custody that changes only when the new person accepts, independent physical checks, and disposal.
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
  custodian_invalid: "Choose an active person in this company.",
  invoice_not_found: "That invoice was not found.",
  invoice_not_matched: "Only an invoice that matched its order and delivery can be used.",
  currency_not_supported: "Only naira invoices can be used.",
  amount_invalid: "Write the cost of this asset in naira.",
  over_invoice: "The assets from this invoice would cost more than the invoice.",
  separation_of_duties: "The person who submitted the invoice cannot register the asset.",
  asset_not_found: "That asset was not found.",
  asset_not_in_use: "That asset is not in use any more.",
  not_custodian: "Only the person holding the asset can hand it over.",
  not_receiver: "Only the person receiving the asset can answer.",
  handover_open: "A handover is already waiting for an answer.",
  handover_not_found: "That handover was not found.",
  handover_out_of_order: "That handover was already answered.",
  handover_stale: "The asset changed since the offer. Offer it again.",
  location_required: "Write where the asset was found.",
  asset_evidence_required: "Upload physical evidence for this asset first, and have it accepted by a different person.",
  reason_required: "Say why, in at least 10 characters.",
  disposal_not_found: "That disposal request was not found.",
  disposal_out_of_order: "That disposal request was already decided.",
  senior_approval_required: "Assets of this value need the owner or a director to decide.",
  "23505": "That tag is already used.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Doc = { id: string; state: string; by: string; mine: boolean };
export type Asset = { id: string; tag: string; description: string; category: string; costMinor: number; location: string; custodian: string; mine: boolean; state: string; verifiedAt: string | null; offeredTo: string | null; offerId: string | null; offerToMe: boolean; disposalId: string | null; disposalMine: boolean; disposalReason: string | null; docs: Doc[] };
export type Person = { id: string; name: string; role: string };

export type InvoiceLeft = { id: string; no: string; supplier: string; leftMinor: number; mine: boolean };

export async function overview(company: Owner, me: string): Promise<{ assets: Asset[]; people: Person[]; invoices: InvoiceLeft[] }> {
  return withTenant(company.tenant, async (db) => {
    const a = await db.query(
      `select a.id, a.tag, a.description, a.category, a.cost_minor, a.location, a.custodian, a.state, a.last_verified_at, i.display_name
         from core.assets a join core.identities i on i.id = a.custodian order by a.state = 'DISPOSED', lower(a.tag)`, []);
    const h = await db.query(
      `select h.id, h.asset_id, h.to_id, i.display_name from core.asset_handovers h join core.identities i on i.id = h.to_id where h.state = 'OFFERED'`, []);
    const d = await db.query(`select id, asset_id, requested_by, reason from core.asset_disposals where state = 'REQUESTED'`, []);
    const e = await db.query(
      `select e.id, e.subject_ref, e.state, e.submitted_by, p.display_name from core.evidence_objects e join core.identities p on p.id = e.submitted_by
        where e.subject_type = 'asset' and e.evidence_type in ('physical_measurement', 'inspection') order by e.event_at`, []);
    const m = await db.query(`select i.id, i.display_name, m.role from core.memberships m join core.identities i on i.id = m.identity_id where m.status = 'active' and m.role <> 'system' order by i.display_name`, []);
    const v = await db.query(
      `select v.id, v.invoice_no, v.submitted_by, s.name, v.amount_minor - coalesce((select sum(x.cost_minor) from core.assets x where x.invoice_id = v.id), 0) as left_minor
         from core.invoices v join core.suppliers s on s.id = v.supplier_id where v.state = 'MATCHED' and v.currency = 'NGN' order by v.created_at desc limit 40`, []);
    return {
      invoices: v.rows.filter((x) => Number(x.left_minor) > 0).map((x) => ({ id: String(x.id), no: String(x.invoice_no), supplier: String(x.name), leftMinor: Number(x.left_minor), mine: String(x.submitted_by) === me })),
      assets: a.rows.map((x) => {
        const offer = h.rows.find((y) => String(y.asset_id) === String(x.id));
        const disposal = d.rows.find((y) => String(y.asset_id) === String(x.id));
        return {
          id: String(x.id), tag: String(x.tag), description: String(x.description), category: String(x.category), costMinor: Number(x.cost_minor), location: String(x.location),
          custodian: String(x.display_name), mine: String(x.custodian) === me, state: String(x.state), verifiedAt: x.last_verified_at ? new Date(String(x.last_verified_at)).toISOString().slice(0, 10) : null,
          offeredTo: offer ? String(offer.display_name) : null, offerId: offer ? String(offer.id) : null, offerToMe: offer ? String(offer.to_id) === me : false,
          disposalId: disposal ? String(disposal.id) : null, disposalMine: disposal ? String(disposal.requested_by) === me : false, disposalReason: disposal ? String(disposal.reason) : null,
          docs: e.rows.filter((y) => String(y.subject_ref) === String(x.id)).map((y) => ({ id: String(y.id), state: String(y.state), by: String(y.display_name), mine: String(y.submitted_by) === me })),
        };
      }),
      people: m.rows.map((x) => ({ id: String(x.id), name: String(x.display_name), role: String(x.role) })),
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

export async function registerAsset(company: Owner, me: string, input: { tag: unknown; description: unknown; category: unknown; naira: unknown; location: unknown; custodian: unknown }): Promise<Done> {
  const tag = text(input.tag, 40);
  const description = text(input.description, 120);
  const location = text(input.location, 80);
  if (tag.length < 2) return { error: "Write the asset tag, at least 2 characters." };
  if (description.length < 3) return { error: "Describe the asset." };
  if (location.length < 2) return { error: "Write where it is kept." };
  if (!UUID.test(String(input.custodian))) return { error: WORDS.custodian_invalid };
  const cost = input.naira === undefined || input.naira === null || String(input.naira).trim() === "" ? 0 : parseNaira(input.naira);
  if (cost === null) return { error: "Write the cost in naira, or leave it empty." };
  return call(company, "select core.register_asset($1::uuid,$2::uuid,$3,$4,$5,$6::bigint,$7,$8::uuid,$9) as id", [company.tenant, me, tag, description, text(input.category, 40) || "general", cost, location, String(input.custodian), "assets-screen"]);
}

export async function offerHandover(company: Owner, me: string, asset: unknown, to: unknown): Promise<Done> {
  if (!UUID.test(String(asset))) return { error: WORDS.asset_not_found };
  if (!UUID.test(String(to))) return { error: WORDS.custodian_invalid };
  return call(company, "select core.offer_handover($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5) as id", [company.tenant, me, String(asset), String(to), "assets-screen"]);
}

export async function respondHandover(company: Owner, me: string, handover: unknown, accept: unknown): Promise<Done> {
  if (!UUID.test(String(handover))) return { error: WORDS.handover_not_found };
  if (accept !== true && accept !== false) return { error: "Choose accept or decline." };
  return call(company, "select core.respond_handover($1::uuid,$2::uuid,$3::uuid,$4::boolean,$5) as id", [company.tenant, me, String(handover), accept, "assets-screen"]);
}

/** Uses the newest accepted physical evidence for this asset that someone else supplied. */
export async function verify(company: Owner, me: string, asset: unknown, location: unknown): Promise<Done> {
  if (!UUID.test(String(asset))) return { error: WORDS.asset_not_found };
  const where = text(location, 80);
  if (where.length < 2) return { error: WORDS.location_required };
  try {
    await withTenant(company.tenant, async (db) => {
      const found = await db.query(
        "select id from core.evidence_objects where subject_type = 'asset' and subject_ref = $1 and evidence_type in ('physical_measurement','inspection') and state = 'ACCEPTED' and submitted_by <> $2::uuid order by event_at desc limit 1", [String(asset), me]);
      if (!found.rows[0]) throw new Error("asset_evidence_required: none accepted");
      await db.query("select core.verify_asset($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6)", [company.tenant, me, String(asset), where, String(found.rows[0].id), "assets-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function requestDisposal(company: Owner, me: string, asset: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(asset))) return { error: WORDS.asset_not_found };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  try {
    const id = await withTenant(company.tenant, async (db) => {
      const found = await db.query("select id from core.evidence_objects where subject_type = 'asset' and subject_ref = $1 and evidence_type in ('inspection','physical_measurement') and state = 'ACCEPTED' order by event_at desc limit 1", [String(asset)]);
      if (!found.rows[0]) throw new Error("asset_evidence_required: none accepted");
      return (await db.query("select core.request_disposal($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6) as id", [company.tenant, me, String(asset), why, String(found.rows[0].id), "assets-screen"])).rows[0]?.id;
    });
    return id ? { ok: true, id: String(id) } : { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function decideDisposal(company: Owner, me: string, id: unknown, decision: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.disposal_not_found };
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.decide_disposal($1::uuid,$2::uuid,$3::uuid,$4,$5,$6) as id", [company.tenant, me, String(id), decision, why, "assets-screen"]);
}

export async function registerFromInvoice(company: Owner, me: string, input: { invoice: unknown; tag: unknown; description: unknown; category: unknown; naira: unknown; location: unknown; custodian: unknown }): Promise<Done> {
  const tag = text(input.tag, 40);
  const description = text(input.description, 120);
  const location = text(input.location, 80);
  if (!UUID.test(String(input.invoice))) return { error: WORDS.invoice_not_found };
  if (tag.length < 2) return { error: "Write the asset tag, at least 2 characters." };
  if (description.length < 3) return { error: "Describe the asset." };
  if (location.length < 2) return { error: "Write where it is kept." };
  if (!UUID.test(String(input.custodian))) return { error: WORDS.custodian_invalid };
  const cost = parseNaira(input.naira);
  if (cost === null || cost <= 0) return { error: WORDS.amount_invalid };
  return call(company, "select core.register_asset_from_invoice($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7::bigint,$8,$9::uuid,$10) as id", [company.tenant, me, String(input.invoice), tag, description, text(input.category, 40) || "general", cost, location, String(input.custodian), "assets-screen"]);
}
