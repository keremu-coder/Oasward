// Surprise spot-checks on payments that have gone out. The database picks the payments at random (migration 061) so nobody can predict or steer the pick,
// and only a person who took no part in a payment may check it. A result of "could not match" is a reason to ask, never a finding against anyone.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RESULTS = ["matched", "could_not_match", "explained"] as const;

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  count_invalid: "Draw between 1 and 10 payments.",
  result_invalid: "Choose matched, could not match, or explained.",
  check_not_found: "That check was not found.",
  check_closed: "That check is already recorded.",
  separation_of_duties: "You took part in this payment, so someone else must check it.",
  note_required: "Say what you compared, in at least 20 characters.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type SpotCheck = {
  id: string; drawnOn: string; paymentId: string; naira: string; currency: string; supplier: string; paymentState: string;
  state: string; result: string | null; checkedAt: string | null; note: string; canCheck: boolean;
};

const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").slice(0, 10));
const money = (minor: unknown) => {
  const digits = String(minor ?? "0").replace(/[^0-9]/g, "").padStart(3, "0");
  const whole = digits.slice(0, -2).replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${whole}.${digits.slice(-2)}`;
};

export async function draw(company: Owner, me: string, count: unknown): Promise<{ ok: true; drawn: number } | { error: string }> {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > 10) return { error: WORDS.count_invalid };
  try {
    const drawn = await withTenant(company.tenant, async (db) => {
      const out = await db.query("select core.draw_spot_checks($1::uuid,$2::uuid,$3::int,$4) as n", [company.tenant, me, n, "spot-checks-screen"]);
      return Number(out.rows[0]?.n ?? 0);
    });
    return { ok: true, drawn };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function list(company: Owner, me: string): Promise<{ checks: SpotCheck[] } | { error: string }> {
  try {
    return await withTenant(company.tenant, async (db) => {
      const out = await db.query("select id, drawn_on, payment_id, amount_minor, currency, supplier_name, payment_state, state, result, checked_at, note, can_check from core.list_spot_checks($1::uuid,$2::uuid,$3)", [company.tenant, me, "spot-checks-screen"]);
      return {
        checks: out.rows.map((row) => ({
          id: String(row.id), drawnOn: day(row.drawn_on), paymentId: String(row.payment_id), naira: money(row.amount_minor), currency: String(row.currency),
          supplier: String(row.supplier_name ?? "A supplier"), paymentState: String(row.payment_state), state: String(row.state), result: row.result ? String(row.result) : null,
          checkedAt: row.checked_at ? String(row.checked_at) : null, note: String(row.note ?? ""), canCheck: row.can_check === true,
        })),
      };
    });
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function record(company: Owner, me: string, id: unknown, result: unknown, note: unknown): Promise<{ ok: true } | { error: string }> {
  if (!UUID.test(String(id ?? ""))) return { error: WORDS.check_not_found };
  if (!(RESULTS as readonly unknown[]).includes(result)) return { error: WORDS.result_invalid };
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query("select core.record_spot_check($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), result, String(note ?? "").slice(0, 500), "spot-checks-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}
