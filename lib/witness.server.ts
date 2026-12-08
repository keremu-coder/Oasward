// The outside witness: a private, read-only link that shows an outside person every time the owner steps around a control (migration 062).
// The company id and the secret travel after the # of the link, so no server log sees them; only a hash of the secret is stored.
import { createHash, randomBytes } from "node:crypto";
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{20,64}$/;

const WORDS: Record<string, string> = {
  permission_denied: "Only the owner can do this.",
  label_required: "Say who the witness is, for example the external accountant's name.",
  too_many_witnesses: "Three witnesses at most. End one first.",
  witness_not_found: "That witness link was not found, or it is already ended.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";
const hashOf = (secret: string): Buffer => createHash("sha256").update(secret).digest();

export type WitnessEvent = { seq: number; on: string; what: string; by: string; oldMinor: string | null; newMinor: string | null };
export type WitnessView =
  | { status: "open"; company: string; label: string; events: WitnessEvent[]; headSeq: number; headHash: string }
  | { status: "ended"; company: string; label: string; endedOn: string };
export type WitnessLink = { id: string; label: string; createdAt: string; lastSeenAt: string | null; endedAt: string | null };

export async function makeWitness(company: Owner, me: string, label: unknown): Promise<{ ok: true; path: string } | { error: string }> {
  const name = String(label ?? "").trim().slice(0, 80);
  if (name.length < 3) return { error: WORDS.label_required };
  const secret = randomBytes(18).toString("base64url");
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query("select core.make_witness_link($1::uuid,$2::uuid,$3,$4::bytea,$5)", [company.tenant, me, name, hashOf(secret), "witness-screen"]);
    });
    return { ok: true, path: `/witness#${company.tenant}.${secret}` };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function listWitnesses(company: Owner, me: string): Promise<{ links: WitnessLink[] } | { error: string }> {
  try {
    return await withTenant(company.tenant, async (db) => {
      const out = await db.query("select id, label, created_at, last_seen_at, revoked_at from core.list_witness_links($1::uuid,$2::uuid)", [company.tenant, me]);
      return {
        links: out.rows.map((row) => ({
          id: String(row.id), label: String(row.label), createdAt: String(row.created_at),
          lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null, endedAt: row.revoked_at ? String(row.revoked_at) : null,
        })),
      };
    });
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function endWitness(company: Owner, me: string, id: unknown): Promise<{ ok: true } | { error: string }> {
  if (!UUID.test(String(id ?? ""))) return { error: WORDS.witness_not_found };
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query("select core.revoke_witness_link($1::uuid,$2::uuid,$3::uuid,$4)", [company.tenant, me, String(id), "witness-screen"]);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/** What the witness sees. Every kind of failure sounds the same, so a guess learns nothing. */
export async function viewAsWitness(input: { company: unknown; secret: unknown }): Promise<{ view: WitnessView } | { error: string }> {
  const company = String(input.company ?? "");
  const secret = String(input.secret ?? "");
  const bad = { error: "This link is not valid. Ask the owner for a new one." };
  if (!UUID.test(company) || !SECRET.test(secret)) return bad;
  try {
    const raw = await withTenant(company.toLowerCase(), async (db) => {
      const out = await db.query("select core.witness_view($1::uuid,$2::bytea) as v", [company.toLowerCase(), hashOf(secret)]);
      return out.rows[0]?.v as Record<string, unknown> | null | undefined;
    }, "auth");
    if (!raw || typeof raw !== "object") return bad;
    if (raw.status === "ended") return { view: { status: "ended", company: String(raw.company ?? ""), label: String(raw.label ?? ""), endedOn: String(raw.ended_on ?? "") } };
    if (raw.status !== "open") return bad;
    const events = Array.isArray(raw.events) ? raw.events : [];
    return {
      view: {
        status: "open", company: String(raw.company ?? ""), label: String(raw.label ?? ""),
        events: events.map((event: Record<string, unknown>) => ({
          seq: Number(event.seq), on: String(event.on ?? ""), what: String(event.what ?? ""), by: String(event.by ?? ""),
          oldMinor: event.old_minor == null ? null : String(event.old_minor), newMinor: event.new_minor == null ? null : String(event.new_minor),
        })),
        headSeq: Number(raw.head_seq ?? 0), headHash: String(raw.head_hash ?? ""),
      },
    };
  } catch {
    return bad;
  }
}
