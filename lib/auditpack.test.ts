import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildManifest, verifyPack, type PackEvent } from "./auditpack";

// Two real chains produced by the database itself (core.audit_hash), one with non-ASCII text in the payload.
const chains: PackEvent[][] = JSON.parse(readFileSync(new URL("./fixtures/audit-chains.json", import.meta.url), "utf8"));
const copy = (c: PackEvent[]): PackEvent[] => JSON.parse(JSON.stringify(c));

test("the offline check agrees with the database on real chains", () => {
  for (const c of chains) {
    const v = verifyPack(c);
    assert.equal(v.ok, true);
    if (v.ok) { assert.equal(v.count, c.length); assert.equal(v.firstSeq, 1); assert.equal(v.headHash, c[c.length - 1].hash); }
  }
});

test("changing any field of any record is caught at that record", () => {
  const fields: (keyof PackEvent)[] = ["actor", "action", "targetType", "targetId", "occurredUtc", "source", "correlation", "evidenceRefs", "payloadText"];
  for (const f of fields) {
    const c = copy(chains[1]); (c[3] as Record<string, unknown>)[f] = "x" + String(c[3][f] ?? "");
    assert.deepEqual(verifyPack(c), { ok: false, brokenAtSeq: c[3].seq, why: "wrong_hash" }, f);
  }
});

test("removing, reordering, relinking and mixing records are caught", () => {
  const gap = copy(chains[0]); gap.splice(4, 1);
  assert.deepEqual(verifyPack(gap), { ok: false, brokenAtSeq: gap[4].seq, why: "gap_or_reorder" });
  const swapped = copy(chains[0]); [swapped[2], swapped[3]] = [swapped[3], swapped[2]];
  assert.equal((verifyPack(swapped) as { ok: false; why: string }).why, "gap_or_reorder");
  const relink = copy(chains[0]); relink[5].prevHash = "1".repeat(64);
  assert.equal((verifyPack(relink) as { ok: false; why: string }).why, "wrong_link");
  const mixed = copy(chains[0]); mixed[2] = { ...chains[1][2] };
  assert.equal((verifyPack(mixed) as { ok: false; why: string }).why, "mixed_companies");
  assert.equal((verifyPack([]) as { ok: false; why: string }).why, "empty");
  assert.equal((verifyPack(chains[0].slice(1)) as { ok: false; why: string }).why, "gap_or_reorder", "a full history cannot start after record 1");
});

test("a later page verifies when started from the fingerprint before it", () => {
  const c = chains[0]; const tail = c.slice(4);
  assert.equal(verifyPack(tail, c[3].hash).ok, true);
  assert.equal(verifyPack(tail, "2".repeat(64)).ok, false);
});

test("the manifest states completeness and refuses a broken pack", () => {
  const m = buildManifest(chains[0]);
  assert.ok(!("error" in m)); if (!("error" in m)) { assert.equal(m.complete, true); assert.equal(m.count, 9); assert.match(m.fileSha256, /^[0-9a-f]{64}$/); }
  const part = buildManifest(chains[0].slice(4));
  assert.ok(!("error" in part)); if (!("error" in part)) assert.equal(part.complete, false);
  const bad = copy(chains[0]); bad[2].payloadText = "{}";
  assert.ok("error" in buildManifest(bad));
});
