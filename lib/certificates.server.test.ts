import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { attachCertificate, overview, recordCertificate, sayWhy, setRequired } from "./certificates.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const D = "33333333-3333-4333-8333-333333333333";
const I = "44444444-4444-4444-8444-444444444444";
const C = "55555555-5555-4555-8555-555555555555";
const EV = "66666666-6666-4666-8666-666666666666";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { noMove?: boolean; noEvidence?: boolean; failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(attach_issue_certificate|set_certificate_required)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.stock_moves where kind = 'receipt'")) return { rows: opts.noMove ? [] : [{ item_id: I }] };
      if (text.includes("from core.evidence_objects where subject_type = 'delivery'")) return { rows: opts.noEvidence ? [] : [{ id: EV }] };
      if (text.includes("from core.stock_items order")) return { rows: [{ id: I, name: "Steel plate", unit: "sheet", certificate_required: true }] };
      if (text.includes("from core.material_certificates c join")) return { rows: [{ id: C, item_id: I, name: "Steel plate", cert_no: "MC-1", heat_no: "H-9", mill: "Mill", quantity: "60", description: "Plate", used: "40" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await setRequired(company, ME, "x", true)));
  assert.ok("error" in (await setRequired(company, ME, I, "yes")));
  assert.ok("error" in (await recordCertificate(company, ME, { delivery: "x", certNo: "MC-1", heatNo: "H-9", mill: "", quantity: 5 })));
  assert.ok("error" in (await recordCertificate(company, ME, { delivery: D, certNo: "M", heatNo: "H-9", mill: "", quantity: 5 })));
  assert.ok("error" in (await recordCertificate(company, ME, { delivery: D, certNo: "MC-1", heatNo: "H-9", mill: "", quantity: 0 })));
  assert.ok("error" in (await recordCertificate(company, ME, { delivery: D, certNo: "MC-1", heatNo: "H-9", mill: "", quantity: 2.5 })));
  assert.ok("error" in (await attachCertificate(company, ME, { issue: "x", certificate: C, quantity: 5 })));
  assert.ok("error" in (await attachCertificate(company, ME, { issue: I, certificate: C, quantity: -1 })));
  assert.equal(log.length, 0);
});

test("a certificate is recorded for the item on the shelf record, with a document someone else accepted", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await recordCertificate(company, ME, { delivery: D, certNo: " MC-1 ", heatNo: "H-9", mill: "Mill A", quantity: "60" }), { ok: true });
  const call = log.find((x) => x.startsWith("core.record_material_certificate")) ?? "";
  assert.ok(call.includes(I) && call.includes(D) && call.includes(EV) && call.includes("MC-1") && call.includes(ME));
  const evidenceQuery = log.find((x) => x.startsWith("id:") || x.includes(EV)) ?? "";
  assert.ok(evidenceQuery);
});

test("no shelf record or no accepted document stops it before the database function", async () => {
  const log: string[] = [];
  useCorePool(fake(log, { noMove: true }));
  const a = await recordCertificate(company, ME, { delivery: D, certNo: "MC-1", heatNo: "H-9", mill: "", quantity: 5 });
  assert.ok("error" in a && a.error.includes("shelf record"));
  useCorePool(fake(log, { noEvidence: true }));
  const b = await recordCertificate(company, ME, { delivery: D, certNo: "MC-1", heatNo: "H-9", mill: "", quantity: 5 });
  assert.ok("error" in b && b.error.includes("document"));
  assert.ok(!log.some((x) => x.startsWith("core.record_material_certificate")));
});

test("attaching and requiring go to the database with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await attachCertificate(company, ME, { issue: I, certificate: C, quantity: "20" }), { ok: true });
  assert.deepEqual(await setRequired(company, ME, I, true), { ok: true });
  assert.ok(log.some((x) => x.startsWith("core.attach_issue_certificate") && x.includes(ME) && x.includes("20")));
  assert.ok(log.some((x) => x.startsWith("core.set_certificate_required") && x.includes(ME)));
});

test("the overview shows how much of a certificate is left", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME);
  assert.equal(o.items[0].required, true);
  assert.equal(o.certs[0].quantity - o.certs[0].used, 20);
});

test("database refusals become plain words", async () => {
  useCorePool(fake([], { failWith: "certificate_exceeded: only 3 is left on this certificate" }));
  const r = await attachCertificate(company, ME, { issue: I, certificate: C, quantity: 5 });
  assert.ok("error" in r && r.error.includes("does not have that much left"));
  assert.ok(sayWhy(new Error("odd")).includes("Nothing was changed"));
});
