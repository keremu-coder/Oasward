// Exchange rates for foreign-currency purchases. Finance records the naira price of one unit; a different person (owner, director or auditor) confirms it.
// Only a confirmed rate from the last 14 days counts, and every size rule (senior approval, owner review, very large release) uses it.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must confirm the rate. Nobody confirms the rate they recorded.",
  rate_for_base_currency: "Naira is the company currency and needs no rate.",
  source_required: "Say where the rate came from, in at least 5 characters.",
  already_confirmed: "This rate is already confirmed.",
  rate_not_found: "That rate was not found.",
  "23514": "Check the rate and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

/** "1500" or "1500.50" naira per unit to kobo per unit, without floating point. Null when it is not a sensible rate. */
export function toKobo(input: unknown): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(String(input ?? "").trim().replace(/,/g, ""));
  if (!m) return null;
  const kobo = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return kobo >= 1 && kobo <= 100000000 ? kobo : null;
}

export type Rate = { id: string; currency: string; nairaPerUnit: string; source: string; recordedBy: string; recordedAt: string; confirmedBy: string | null; usable: boolean; mine: boolean };

export async function overview(company: Owner, me: string): Promise<{ rates: Rate[] }> {
  return withTenant(company.tenant, async (db) => {
    const r = await db.query(
      `select r.id, r.currency, r.kobo_per_unit, r.source_note, r.recorded_by, r.recorded_at, a.display_name as recorder, b.display_name as confirmer,
              (c.confirmed_at is not null and c.confirmed_at > now() - interval '14 days') as usable
         from core.fx_rates r join core.identities a on a.id = r.recorded_by
         left join core.fx_confirmations c on c.rate_id = r.id left join core.identities b on b.id = c.confirmed_by
        order by r.recorded_at desc limit 40`, []);
    return {
      rates: r.rows.map((x) => {
        const kobo = Number(x.kobo_per_unit);
        return {
          id: String(x.id), currency: String(x.currency), nairaPerUnit: `${Math.floor(kobo / 100)}.${String(kobo % 100).padStart(2, "0")}`, source: String(x.source_note),
          recordedBy: String(x.recorder), recordedAt: new Date(String(x.recorded_at)).toISOString(), confirmedBy: x.confirmer ? String(x.confirmer) : null, usable: Boolean(x.usable), mine: String(x.recorded_by) === me,
        };
      }),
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

export async function recordRate(company: Owner, me: string, input: { currency: unknown; nairaPerUnit: unknown; source: unknown }): Promise<Done> {
  const currency = String(input.currency ?? "").trim().toUpperCase();
  const kobo = toKobo(input.nairaPerUnit);
  const source = String(input.source ?? "").trim().slice(0, 200);
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "Write the currency as three letters, for example USD." };
  if (currency === "NGN") return { error: WORDS.rate_for_base_currency };
  if (kobo === null) return { error: "Write the naira price of one unit, for example 1500 or 1500.50." };
  if (source.length < 5) return { error: WORDS.source_required };
  return call(company, "select core.record_fx_rate($1::uuid,$2::uuid,$3,$4::bigint,$5,$6)", [company.tenant, me, currency, kobo, source, "rates-screen"]);
}

export async function confirmRate(company: Owner, me: string, id: unknown): Promise<Done> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) return { error: "That rate was not found." };
  return call(company, "select core.confirm_fx_rate($1::uuid,$2::uuid,$3::uuid,$4)", [company.tenant, me, String(id), "rates-screen"]);
}
