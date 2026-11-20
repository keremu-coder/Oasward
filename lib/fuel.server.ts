// Fuel in `core`: the holder of a vehicle or generator confirms the fuel it received, with the meter reading, against a stock issue.
// The database enforces every rule. This module checks the input, uses the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "The person who handed out the fuel cannot confirm it was received.",
  issue_not_found: "That fuel request was not found.",
  issue_out_of_order: "That fuel has not been handed out yet.",
  already_confirmed: "This fuel was already confirmed.",
  not_fuel: "Only items counted in litres are fuel.",
  asset_not_found: "That asset was not found.",
  asset_not_in_use: "That asset is not in use any more.",
  not_custodian: "Only the person holding the vehicle or generator confirms its fuel.",
  reading_invalid: "Write the meter reading, for example the hours or kilometres.",
  reading_not_higher: "The meter reading must be higher than the last one for this asset.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Waiting = { issue: string; item: string; litres: number; purpose: string; by: string };
export type Mine = { id: string; tag: string; description: string; lastReading: number | null };
export type Entry = { id: string; tag: string; litres: number; reading: number; by: string; mine: boolean };
export type Flag = { kind: string; tag: string | null; litres: number; detail: string };

export async function overview(company: Owner, me: string, canWatch: boolean): Promise<{ waiting: Waiting[]; mine: Mine[]; entries: Entry[]; flags: Flag[] }> {
  return withTenant(company.tenant, async (db) => {
    const w = await db.query(
      `select s.id, s.quantity, s.purpose, i.name, p.display_name from core.stock_issues s join core.stock_items i on i.id = s.item_id join core.identities p on p.id = s.issued_by
        where s.state = 'ISSUED' and lower(btrim(i.unit)) in ('litre', 'litres', 'l') and not exists (select 1 from core.fuel_logs f where f.issue_id = s.id) order by s.created_at`, []);
    const a = await db.query(
      `select a.id, a.tag, a.description, (select max(f.reading) from core.fuel_logs f where f.asset_id = a.id) as last_reading
         from core.assets a where a.custodian = $1::uuid and a.state = 'IN_USE' order by lower(a.tag)`, [me]);
    const l = await db.query(
      `select f.id, f.litres, f.reading, f.logged_by, a.tag, p.display_name from core.fuel_logs f join core.assets a on a.id = f.asset_id join core.identities p on p.id = f.logged_by order by f.created_at desc limit 30`, []);
    let flags: Flag[] = [];
    if (canWatch) {
      const f = await db.query("select kind, asset_id, issue_id, litres, detail from core.fuel_flags($1::uuid,$2::uuid)", [company.tenant, me]);
      const tags = await db.query("select id, tag from core.assets", []);
      flags = f.rows.map((x) => ({ kind: String(x.kind), tag: x.asset_id ? String(tags.rows.find((y) => String(y.id) === String(x.asset_id))?.tag ?? "") || null : null, litres: Number(x.litres), detail: String(x.detail) }));
    }
    return {
      waiting: w.rows.map((x) => ({ issue: String(x.id), item: String(x.name), litres: Number(x.quantity), purpose: String(x.purpose), by: String(x.display_name) })),
      mine: a.rows.map((x) => ({ id: String(x.id), tag: String(x.tag), description: String(x.description), lastReading: x.last_reading === null || x.last_reading === undefined ? null : Number(x.last_reading) })),
      entries: l.rows.map((x) => ({ id: String(x.id), tag: String(x.tag), litres: Number(x.litres), reading: Number(x.reading), by: String(x.display_name), mine: String(x.logged_by) === me })),
      flags,
    };
  });
}

type Done = { ok: true } | { error: string };

/** The reading is typed with one decimal at most, for hours or kilometres. */
export function parseReading(value: unknown): number | null {
  const s = String(value ?? "").trim().replace(/,/g, "");
  if (!/^\d{1,9}(\.\d)?$/.test(s)) return null;
  return Number(s);
}

export async function confirm(company: Owner, me: string, issue: unknown, asset: unknown, reading: unknown): Promise<Done> {
  if (!UUID.test(String(issue))) return { error: WORDS.issue_not_found };
  if (!UUID.test(String(asset))) return { error: WORDS.asset_not_found };
  const r = parseReading(reading);
  if (r === null) return { error: WORDS.reading_invalid };
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query("select core.log_fuel($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::numeric,$6)", [company.tenant, me, String(issue), String(asset), r, "fuel-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}
