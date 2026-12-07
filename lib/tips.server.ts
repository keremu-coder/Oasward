// The anonymous tip channel. The owner makes a private link; anyone holding it can send a tip with no sign-in, and the database keeps no sender.
// The company id and the secret travel after the # of the link, so they never reach a server log or a referrer. The owner and the auditor read tips.
// The database decides who may read and handle (migration 056); this module checks the input, hashes the secret and says why in plain words.
import { createHash, randomBytes } from "node:crypto";
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

export const CATEGORIES = ["payment", "supplier", "payroll", "stock", "owner_or_manager", "other"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{20,64}$/;

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  note_required: "Say what was checked. If the records confirmed it, name the record, in at least 40 characters.",
  outcome_required: "Say whether the records confirmed it, did not confirm it, or it was unfounded.",
  tip_not_found: "That tip was not found.",
  tip_state_invalid: "Choose looked at or closed.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

const hashOf = (secret: string): Buffer => createHash("sha256").update(secret).digest();

export type Tip = { id: string; receivedOn: string; category: string; body: string; state: string; outcome: string | null; handledAt: string | null; note: string };
export const OUTCOMES = ["confirmed", "not_confirmed", "unfounded"] as const;

/** The owner makes a new link. The old one stops working. The secret is shown once and is not kept in readable form. */
export async function makeLink(company: Owner, me: string): Promise<{ ok: true; path: string } | { error: string }> {
  const secret = randomBytes(18).toString("base64url");
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query("select core.make_tip_link($1::uuid,$2::uuid,$3::bytea,$4)", [company.tenant, me, hashOf(secret), "tips-screen"]);
    });
    return { ok: true, path: `/tip#${company.tenant}.${secret}` };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/** A tip from anyone holding the link. Every kind of failure sounds the same, so a guess learns nothing. */
export async function submitTip(input: { company: unknown; secret: unknown; category: unknown; body: unknown }): Promise<{ ok: true } | { error: string; status: 400 | 429 }> {
  const company = String(input.company ?? "");
  const secret = String(input.secret ?? "");
  const category = String(input.category ?? "");
  const body = String(input.body ?? "").trim();
  const bad = { error: "This link is not valid. Ask for a new one.", status: 400 } as const;
  if (!UUID.test(company) || !SECRET.test(secret)) return bad;
  if (!(CATEGORIES as readonly string[]).includes(category)) return { error: "Choose what this is about.", status: 400 };
  if (body.length < 10) return { error: "Write a little more, at least a sentence.", status: 400 };
  if (body.length > 3000) return { error: "That is too long. Keep it under 3,000 characters.", status: 400 };
  try {
    const answer = await withTenant(company.toLowerCase(), async (db) => {
      const out = await db.query("select core.submit_tip($1::uuid,$2::bytea,$3,$4) as r", [company.toLowerCase(), hashOf(secret), category, body]);
      return String(out.rows[0]?.r ?? "");
    }, "auth");
    if (answer === "ok") return { ok: true };
    if (answer === "full" || answer === "locked") return { error: "Too many tips have come in. Try again tomorrow.", status: 429 };
    return bad;
  } catch {
    return bad;
  }
}

export async function listTips(company: Owner, me: string): Promise<{ tips: Tip[] } | { error: string }> {
  try {
    return await withTenant(company.tenant, async (db) => {
      const out = await db.query("select id, received_on, category, body, state, outcome, handled_at, note from core.list_tips($1::uuid,$2::uuid,$3)", [company.tenant, me, "tips-screen"]);
      return {
        tips: out.rows.map((row) => ({
          id: String(row.id),
          receivedOn: row.received_on instanceof Date ? row.received_on.toISOString().slice(0, 10) : String(row.received_on).slice(0, 10),
          category: String(row.category),
          body: String(row.body),
          state: String(row.state),
          outcome: row.outcome ? String(row.outcome) : null,
          handledAt: row.handled_at ? String(row.handled_at) : null,
          note: String(row.note ?? ""),
        })),
      };
    });
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/**
 * A tip is a lead, never proof: anyone holding the link can say anything about anyone. Closing one needs an outcome and a note on what was checked,
 * and nothing in the system acts on a tip by itself. The database holds the same rules.
 */
export async function handleTip(company: Owner, me: string, id: unknown, state: unknown, outcome: unknown, note: unknown): Promise<{ ok: true } | { error: string }> {
  const tip = String(id ?? "");
  if (!UUID.test(tip)) return { error: WORDS.tip_not_found };
  if (state !== "looked_at" && state !== "closed") return { error: WORDS.tip_state_invalid };
  if (state === "closed" && !(OUTCOMES as readonly unknown[]).includes(outcome)) return { error: WORDS.outcome_required };
  if (state === "looked_at" && outcome) return { error: WORDS.tip_state_invalid };
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query("select core.handle_tip($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7)", [company.tenant, me, tip, state, state === "closed" ? outcome : null, String(note ?? "").slice(0, 500), "tips-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}
