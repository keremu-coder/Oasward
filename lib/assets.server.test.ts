import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { decideDisposal, offerHandover, overview, registerAsset, registerFromInvoice, requestDisposal, respondHandover, sayWhy, verify } from "./assets.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const A = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string; accepted?: boolean } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(register_asset|register_asset_from_invoice|offer_handover|respond_handover|verify_asset|request_disposal|decide_disposal)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.assets a")) return { rows: [{ id: A, tag: "GEN-001", description: "Generator", category: "plant", cost_minor: "500000000", location: "Depot", custodian: ME, state: "IN_USE", last_verified_at: null, display_name: "Chidi" }] };
      if (text.includes("from core.asset_handovers h")) return { rows: [{ id: D, asset_id: A, to_id: ME, display_name: "Chidi" }] };
      if (text.includes("from core.asset_disposals")) return { rows: [] };
      if (text.includes("e.subject_type = 'asset'")) return { rows: [{ id: D, subject_ref: A, state: "ACCEPTED", submitted_by: D, display_name: "Amaka" }] };
      if (text.includes("from core.memberships m")) return { rows: [{ id: ME, display_name: "Chidi", role: "owner" }] };
      if (text.includes("evidence_type in ('physical_measurement','inspection')") || text.includes("evidence_type in ('inspection','physical_measurement')")) return { rows: opts.accepted === false ? [] : [{ id: D }] };
      return { rows: [{ id: D }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await registerAsset(company, ME, { tag: "x", description: "Generator", category: "", naira: "", location: "Depot", custodian: A })));
  assert.ok("error" in (await registerAsset(company, ME, { tag: "GEN-1", description: "Generator", category: "", naira: "lots", location: "Depot", custodian: A })));
  assert.ok("error" in (await registerAsset(company, ME, { tag: "GEN-1", description: "Generator", category: "", naira: "", location: "Depot", custodian: "nobody" })));
  assert.ok("error" in (await offerHandover(company, ME, "bad", D)));
  assert.ok("error" in (await respondHandover(company, ME, D, "yes")));
  assert.ok("error" in (await verify(company, ME, A, "x")));
  assert.ok("error" in (await requestDisposal(company, ME, A, "short")));
  assert.ok("error" in (await decideDisposal(company, ME, D, "approve", "short")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await registerAsset(company, ME, { tag: "GEN-001", description: "Generator", category: "plant", naira: "5,000,000", location: "Depot", custodian: A }), { ok: true, id: D });
  await offerHandover(company, ME, A, D);
  await respondHandover(company, ME, D, true);
  await verify(company, ME, A, "Depot two");
  await requestDisposal(company, ME, A, "beyond repair, engine seized");
  await decideDisposal(company, ME, D, "approve", "seen and agreed it is dead");
  for (const name of ["register_asset", "offer_handover", "respond_handover", "verify_asset", "request_disposal", "decide_disposal"]) {
    assert.ok(log.some((line) => line.startsWith("core." + name) && line.includes(ME)), name);
  }
  assert.ok(log.find((line) => line.startsWith("core.register_asset"))!.includes("500000000"));
});

test("a check or write-off needs accepted evidence", async () => {
  useCorePool(fake([], { accepted: false }));
  const none = await verify(company, ME, A, "Depot");
  assert.ok("error" in none && /physical evidence/.test(none.error));
  const nope = await requestDisposal(company, ME, A, "beyond repair, engine seized");
  assert.ok("error" in nope && /evidence/.test(nope.error));
});

test("the overview shows holders, offers and evidence", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME);
  assert.equal(o.assets[0].mine, true);
  assert.equal(o.assets[0].offerToMe, true);
  assert.equal(o.assets[0].docs[0].state, "ACCEPTED");
  assert.equal(o.people[0].role, "owner");
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "not_receiver: only the person receiving the asset can answer" }));
  const out = await respondHandover(company, ME, D, true);
  assert.ok("error" in out && out.error === "Only the person receiving the asset can answer.");
  assert.equal(sayWhy(new Error("boom secret detail")), "That did not work. Nothing was changed.");
});

test("registering from an invoice checks input, then calls the invoice function with the person's identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const base = { invoice: A, tag: "GEN-1", description: "Generator", category: "plant", naira: "4,000,000", location: "Depot", custodian: A };
  assert.ok("error" in (await registerFromInvoice(company, ME, { ...base, invoice: "x" })));
  assert.ok("error" in (await registerFromInvoice(company, ME, { ...base, naira: "" })));
  assert.ok("error" in (await registerFromInvoice(company, ME, { ...base, naira: "0" })));
  assert.ok("error" in (await registerFromInvoice(company, ME, { ...base, tag: "G" })));
  assert.equal(log.length, 0);
  assert.ok("ok" in (await registerFromInvoice(company, ME, base)));
  assert.ok(log.some((x) => x.startsWith("core.register_asset_from_invoice") && x.includes(ME) && x.includes("400000000")));
});

test("an invoice over-spend is a plain sentence", async () => {
  useCorePool(fake([], { failWith: "over_invoice: the assets from this invoice would cost 5 more" }));
  const out = await registerFromInvoice(company, ME, { invoice: A, tag: "GEN-1", description: "Generator", category: "", naira: "1", location: "Depot", custodian: A });
  assert.ok("error" in out && out.error === "The assets from this invoice would cost more than the invoice.");
});
