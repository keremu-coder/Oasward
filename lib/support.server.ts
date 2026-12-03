// Owner consent for support access (roadmap C5). The database enforces the rules (owner authority, fresh authentication,
// 1 to 24 hours, two scopes only, revocable, every use audited). This module checks the input, talks to the database as
// the restricted logins, and turns database errors into plain sentences.
import { recordStepUp, withoutTenant, withTenant } from "./core.server";
import { plainCause } from "./shadow.server";

export const SCOPES = ["diagnostics", "read_summary"] as const;
export type Scope = (typeof SCOPES)[number];

export type Grant = { id: string; scope: string; reason: string; startsAt: string; expiresAt: string; revokedAt: string | null; state: string };

const WORDS: Record<string, string> = {
  owner_authority_required: "Only the owner can do this.",
  fresh_authentication_required: "Type the six numbers again, then try once more.",
  duration_refused: "Choose between 1 and 24 hours.",
  support_grants_reason_check: "Write the reason in at least 10 characters.",
  grant_not_found: "That permission was not found.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? WORDS[String((error as Error | null)?.message ?? "").match(/support_grants_\w+/)?.[0] ?? ""] ?? "That did not work. Nothing was changed.";

export type Owner = { tenant: string; owner: string; key?: string };

/** The core company for a live-book company (made the first time). */
export async function coreOwner(key: string, name: string): Promise<Owner> {
  const org = await withoutTenant(async (db) => {
    const out = await db.query("select core.legacy_org($1,$2,$3,$4) as org", [key, name, "The owner", "support"]);
    return out.rows[0].org as { tenant_id: string; owner_identity_id: string };
  });
  return { tenant: org.tenant_id, owner: org.owner_identity_id, key };
}

export type GrantInput = { scope: unknown; hours: unknown; reason: unknown };

/** Checks the input before the database is touched. */
export function cleanGrant(input: GrantInput): { scope: Scope; hours: number; reason: string } | { error: string } {
  const scope = SCOPES.find((item) => item === input.scope);
  if (!scope) return { error: "Choose what support may look at." };
  const hours = Number(input.hours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 24) return { error: WORDS.duration_refused };
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 10 || reason.length > 300) return { error: "Write the reason in 10 to 300 characters." };
  return { scope, hours, reason };
}

/** Call only after the owner typed fresh six numbers and they were accepted. */
export async function allowSupport(who: Owner, input: GrantInput): Promise<{ ok: true; id: string } | { error: string }> {
  const clean = cleanGrant(input);
  if ("error" in clean) return clean;
  try {
    const step = await recordStepUp(who.tenant, who.owner, "totp");
    const id = await withTenant(who.tenant, async (db) => {
      const out = await db.query("select core.grant_support_access($1::uuid,$2::uuid,$3,$4,$5::int,$6::uuid,$7) as id", [who.tenant, who.owner, clean.scope, clean.reason, clean.hours, step, "support-screen"]);
      return String(out.rows[0].id);
    });
    return { ok: true, id };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function endSupport(who: Owner, grant: string): Promise<{ ok: true } | { error: string }> {
  if (!/^[0-9a-f-]{36}$/i.test(grant)) return { error: WORDS.grant_not_found };
  try {
    await withTenant(who.tenant, (db) => db.query("select core.revoke_support_access($1::uuid,$2::uuid,$3::uuid,$4)", [who.tenant, who.owner, grant, "support-screen"]));
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function listSupport(who: Owner): Promise<Grant[]> {
  return withTenant(who.tenant, async (db) => {
    const out = await db.query("select id, scope, reason, starts_at, expires_at, revoked_at, state from core.list_support_grants($1::uuid)", [who.tenant]);
    return out.rows.map((row) => ({
      id: String(row.id), scope: String(row.scope), reason: String(row.reason), startsAt: new Date(String(row.starts_at)).toISOString(),
      expiresAt: new Date(String(row.expires_at)).toISOString(), revokedAt: row.revoked_at ? new Date(String(row.revoked_at)).toISOString() : null, state: String(row.state),
    }));
  });
}
