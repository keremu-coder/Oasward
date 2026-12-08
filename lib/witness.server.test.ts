import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { endWitness, makeWitness, viewAsWitness } from "./witness.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const company = { tenant: T, owner: ME };
const SECRET = "abcdefghijklmnopqrstuvwx";

function fake(log: { text: string; values: unknown[] }[], view: unknown = null, failWith?: Error): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push({ text, values: values ?? [] });
      if (failWith && /core\.(make_witness_link|revoke_witness_link|witness_view)/.test(text)) throw failWith;
      if (text.includes("core.witness_view")) return { rows: [{ v: view }] };
      return { rows: [{}] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("making a link stores only a hash and returns the secret once after the #", async () => {
  const log: { text: string; values: unknown[] }[] = [];
  useCorePool(fake(log));
  const out = await makeWitness(company, ME, "Mr Adeyemi, external accountant");
  assert.ok("path" in out);
  const secret = out.path.split(".")[1];
  const call = log.find((entry) => entry.text.includes("core.make_witness_link"));
  assert.ok(call);
  assert.ok(Buffer.isBuffer(call.values[3]) && (call.values[3] as Buffer).length === 32);
  assert.ok(!JSON.stringify(call.values).includes(secret));
  assert.ok(out.path.startsWith(`/witness#${T}.`));
});

test("a witness needs a name of at least three letters", async () => {
  const log: { text: string; values: unknown[] }[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await makeWitness(company, ME, "ab")));
  assert.equal(log.length, 0);
});

test("every bad link gets the same answer and bad input never reaches the database", async () => {
  const log: { text: string; values: unknown[] }[] = [];
  useCorePool(fake(log, null), "auth");
  const a = await viewAsWitness({ company: "nope", secret: SECRET });
  const b = await viewAsWitness({ company: T, secret: "short" });
  const c = await viewAsWitness({ company: T, secret: SECRET });
  assert.deepEqual(a, b);
  assert.deepEqual(b, c);
  assert.equal(log.filter((entry) => entry.text.includes("witness_view")).length, 1);
});

test("an open link shows the events, and an ended link says it was ended", async () => {
  const open = { status: "open", company: "Acme", label: "Accountant", head_seq: 9, head_hash: "ab", events: [{ seq: 5, on: "2026-12-01", what: "Released a held payment", by: "Ada (owner)", old_minor: "100", new_minor: null }] };
  useCorePool(fake([], open), "auth");
  const seen = await viewAsWitness({ company: T, secret: SECRET });
  assert.ok("view" in seen && seen.view.status === "open" && seen.view.events.length === 1 && seen.view.headSeq === 9);
  useCorePool(fake([], { status: "ended", company: "Acme", label: "Accountant", ended_on: "2026-12-05" }), "auth");
  const gone = await viewAsWitness({ company: T, secret: SECRET });
  assert.ok("view" in gone && gone.view.status === "ended" && gone.view.endedOn === "2026-12-05");
});

test("a database failure looks like a bad link, and ending needs a real id", async () => {
  useCorePool(fake([], null, new Error("boom")), "auth");
  assert.ok("error" in (await viewAsWitness({ company: T, secret: SECRET })));
  assert.ok("error" in (await endWitness(company, ME, "not-an-id")));
});
