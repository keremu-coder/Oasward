import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { handleTip, listTips, makeLink, submitTip } from "./tips.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const TIP = "33333333-3333-4333-8333-333333333333";
const company = { tenant: T, owner: ME };
const SECRET = "abcdefghijklmnopqrstuvwx";

function fake(log: { text: string; values: unknown[] }[], answer = "ok", failWith?: Error): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push({ text, values: values ?? [] });
      if (failWith && /core\.(make_tip_link|submit_tip|list_tips|handle_tip)/.test(text)) throw failWith;
      if (text.includes("core.submit_tip")) return { rows: [{ r: answer }] };
      if (text.includes("core.list_tips")) return { rows: [{ id: TIP, received_on: new Date("2026-12-01T00:00:00Z"), category: "payment", body: "A tip body that is long enough", state: "new", handled_at: null, note: "" }] };
      return { rows: [{}] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

const good = { company: T, secret: SECRET, category: "payment", body: "The same driver is paid twice for one delivery" };

test("a tip with the right link is passed to the database and records nothing about the sender", async () => {
  const log: { text: string; values: unknown[] }[] = [];
  useCorePool(fake(log), "auth");
  assert.deepEqual(await submitTip(good), { ok: true });
  const call = log.find((entry) => entry.text.includes("core.submit_tip"));
  assert.ok(call);
  assert.equal(call.values.length, 4, "tenant, hashed secret, category, text and nothing else");
  assert.ok(Buffer.isBuffer(call.values[1]) && (call.values[1] as Buffer).length === 32, "the secret goes as a hash");
  assert.ok(!JSON.stringify(call.values).includes(SECRET), "the secret itself is not sent to the database");
});

test("every bad link looks the same, and bad input never reaches the database", async () => {
  const log: { text: string; values: unknown[] }[] = [];
  useCorePool(fake(log, "wrong"), "auth");
  const wrongSecret = await submitTip(good);
  assert.ok("error" in wrongSecret && wrongSecret.status === 400 && /not valid/.test(wrongSecret.error));
  const before = log.length;
  for (const bad of [{ ...good, company: "not-a-uuid" }, { ...good, secret: "short" }, { ...good, secret: "has spaces in it which is not allowed" }, { ...good, category: "gossip" }, { ...good, body: "short" }, { ...good, body: "x".repeat(3001) }, { ...good, body: undefined }]) {
    assert.ok("error" in (await submitTip(bad)));
  }
  assert.equal(log.length, before, "nothing reached the database");
});

test("a failing database answers like a wrong link, not with an error that leaks", async () => {
  useCorePool(fake([], "ok", new Error("boom: 23503 foreign key")), "auth");
  const out = await submitTip(good);
  assert.ok("error" in out && /not valid/.test(out.error));
});

test("a full day or a lockout answers 429", async () => {
  for (const answer of ["full", "locked"]) {
    useCorePool(fake([], answer), "auth");
    const out = await submitTip(good);
    assert.ok("error" in out && out.status === 429);
  }
});

test("the owner makes a link whose secret is shown once and stored only as a hash", async () => {
  const log: { text: string; values: unknown[] }[] = [];
  useCorePool(fake(log));
  const made = await makeLink(company, ME);
  assert.ok("ok" in made);
  const match = /^\/tip#([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,64})$/.exec(made.path);
  assert.ok(match, "the path carries the company and the secret after a #");
  const call = log.find((entry) => entry.text.includes("core.make_tip_link"));
  assert.ok(call && !JSON.stringify(call.values).includes(match[2]));
  useCorePool(fake([], "ok", Object.assign(new Error("permission_denied: tip.manage"), {})));
  const refused = await makeLink(company, ME);
  assert.ok("error" in refused && /cannot do this/.test(refused.error));
});

test("tips are listed and handled through the database, which decides who may", async () => {
  useCorePool(fake([]));
  const out = await listTips(company, ME);
  assert.ok("tips" in out && out.tips[0].receivedOn === "2026-12-01" && out.tips[0].category === "payment" && out.tips[0].outcome === null);
  assert.ok("error" in (await handleTip(company, ME, "nope", "closed", "unfounded", "done")));
  assert.ok("error" in (await handleTip(company, ME, TIP, "new", null, "")));
  assert.ok("error" in (await handleTip(company, ME, TIP, "looked_at", "confirmed", "")), "an outcome belongs only to a closed tip");
  assert.deepEqual(await handleTip(company, ME, TIP, "looked_at", null, ""), { ok: true });
  useCorePool(fake([], "ok", new Error("note_required: say how")));
  const need = await handleTip(company, ME, TIP, "closed", "confirmed", "");
  assert.ok("error" in need && /what was checked/.test(need.error));
});

test("a tip cannot be closed without an outcome, and nothing reaches the database without one", async () => {
  const log: { text: string; values: unknown[] }[] = [];
  useCorePool(fake(log));
  for (const outcome of [undefined, null, "", "guilty"]) {
    const out = await handleTip(company, ME, TIP, "closed", outcome, "Checked the delivery notes and bank lines");
    assert.ok("error" in out && /confirmed it/.test(out.error));
  }
  assert.ok(!log.some((entry) => entry.text.includes("core.handle_tip")));
  assert.deepEqual(await handleTip(company, ME, TIP, "closed", "unfounded", "No record supports this claim at all"), { ok: true });
  const call = log.find((entry) => entry.text.includes("core.handle_tip"));
  assert.ok(call && call.values[4] === "unfounded");
});
