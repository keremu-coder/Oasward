import { withTenant } from "./core.server";
import { buildManifest, type Manifest, type PackEvent } from "./auditpack";
import type { Owner } from "./support.server";

export const PACK_PAGE = 20000;

export const PACK_SQL = `select tenant_id::text as tenant, seq, actor::text as actor, action, target_type, target_id,
  to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as occurred_utc, source, correlation_id,
  coalesce(array_to_string(evidence_refs, ','), '') as evidence_refs, payload::text as payload_text,
  encode(prev_hash, 'hex') as prev_hash, encode(hash, 'hex') as hash
  from core.audit_events where tenant_id = $1::uuid and seq > $2::bigint order by seq limit $3::int`;

/** One page of a company's audit trail in checkable form. `after` is the last record number already held (0 for the start). */
export async function auditPack(company: Owner, after: number): Promise<{ events: PackEvent[]; manifest: Manifest | { error: string }; more: boolean }> {
  const rows = await withTenant(company.tenant, async (db) => (await db.query(PACK_SQL, [company.tenant, Math.max(0, Math.trunc(after)), PACK_PAGE + 1])).rows);
  const more = rows.length > PACK_PAGE;
  const events: PackEvent[] = rows.slice(0, PACK_PAGE).map((r) => ({
    tenant: String(r.tenant), seq: Number(r.seq), actor: r.actor === null ? null : String(r.actor), action: String(r.action), targetType: String(r.target_type), targetId: String(r.target_id),
    occurredUtc: String(r.occurred_utc), source: String(r.source), correlation: r.correlation_id === null ? null : String(r.correlation_id), evidenceRefs: String(r.evidence_refs),
    payloadText: String(r.payload_text), prevHash: String(r.prev_hash), hash: String(r.hash),
  }));
  return { events, manifest: events.length ? buildManifest(events) : { error: "empty" }, more };
}
