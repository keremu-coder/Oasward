// Offline check of an exported audit trail (launch gate 6). Anyone holding the export can recompute every fingerprint and the links between them
// with no access to Oasward's database. It repeats the database rule `core.audit_hash` exactly: sha256 of the joined fields plus the previous fingerprint.
// If the whole history were rewritten and re-linked, this still passes; that is what the signed checkpoints (lib/checkpoint.ts) are for.
import { createHash } from "node:crypto";

export type PackEvent = {
  tenant: string; seq: number; actor: string | null; action: string; targetType: string; targetId: string;
  occurredUtc: string; // 'YYYY-MM-DDTHH:MI:SS.UUUUUU' in UTC, as the database formats it
  source: string; correlation: string | null; evidenceRefs: string; // uuids joined by commas, or ""
  payloadText: string; // the jsonb value as Postgres prints it
  prevHash: string; hash: string; // lower-case hex
};

const ZERO = "0".repeat(64);

export function eventHash(e: PackEvent): string {
  const text = [e.tenant, String(e.seq), e.actor ?? "", e.action, e.targetType, e.targetId, e.occurredUtc, e.source, e.correlation ?? "", e.evidenceRefs, e.payloadText].join("|");
  return createHash("sha256").update(Buffer.concat([Buffer.from(text, "utf8"), Buffer.from(e.prevHash, "hex")])).digest("hex");
}

export type PackVerdict =
  | { ok: true; count: number; firstSeq: number; lastSeq: number; headHash: string }
  | { ok: false; brokenAtSeq: number; why: "wrong_hash" | "wrong_link" | "gap_or_reorder" | "mixed_companies" | "empty" };

/** Walks the events in order. `startPrevHash` is the fingerprint just before the first event (all zeros for a full history, or the hash of the last event of an earlier pack). */
export function verifyPack(events: PackEvent[], startPrevHash: string = ZERO): PackVerdict {
  if (events.length === 0) return { ok: false, brokenAtSeq: 0, why: "empty" };
  let prev = startPrevHash.toLowerCase();
  let expectSeq = events[0].seq;
  if (startPrevHash === ZERO && expectSeq !== 1) return { ok: false, brokenAtSeq: expectSeq, why: "gap_or_reorder" };
  for (const e of events) {
    if (e.tenant !== events[0].tenant) return { ok: false, brokenAtSeq: e.seq, why: "mixed_companies" };
    if (e.seq !== expectSeq) return { ok: false, brokenAtSeq: e.seq, why: "gap_or_reorder" };
    if (e.prevHash.toLowerCase() !== prev) return { ok: false, brokenAtSeq: e.seq, why: "wrong_link" };
    if (eventHash(e) !== e.hash.toLowerCase()) return { ok: false, brokenAtSeq: e.seq, why: "wrong_hash" };
    prev = e.hash.toLowerCase();
    expectSeq += 1;
  }
  const last = events[events.length - 1];
  return { ok: true, count: events.length, firstSeq: events[0].seq, lastSeq: last.seq, headHash: last.hash.toLowerCase() };
}

export type Manifest = { company: string; count: number; firstSeq: number; lastSeq: number; headHash: string; complete: boolean; fileSha256: string };

/** Summary placed beside the export. `complete` is true only when the pack starts at record 1. `fileSha256` is the fingerprint of the exact event list text, so the pack can be matched to what was handed over. */
export function buildManifest(events: PackEvent[]): Manifest | { error: string } {
  const verdict = verifyPack(events, events[0]?.seq === 1 ? ZERO : events[0]?.prevHash ?? ZERO);
  if (!verdict.ok) return { error: `${verdict.why} at record ${verdict.brokenAtSeq}` };
  return {
    company: events[0].tenant, count: verdict.count, firstSeq: verdict.firstSeq, lastSeq: verdict.lastSeq, headHash: verdict.headHash,
    complete: verdict.firstSeq === 1, fileSha256: createHash("sha256").update(JSON.stringify(events)).digest("hex"),
  };
}
