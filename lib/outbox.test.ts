import assert from "node:assert/strict";
import { test } from "node:test";
import { FIELD_FACTS, flush, keep, queueable, refusedList, waiting, WHO, type Store } from "./outbox";

function memory(): Store {
  const data = new Map<string, string>();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value), removeItem: (key) => void data.delete(key) };
}
const as = (store: Store, id: string, company = "co-1") => store.setItem(WHO, JSON.stringify({ id, company }));
const body = (action: string, extra: Record<string, unknown> = {}) => JSON.stringify({ action, ...extra });

test("only recorded facts on known screens may wait on the phone, never a decision, a payment or a person", () => {
  assert.ok(queueable("/api/core/trips", "POST", body("deliver")));
  assert.ok(queueable("/api/core/orders", "POST", body("count")));
  assert.ok(queueable("/api/core/fuel", "POST", body("confirm")));
  for (const [path, action] of [
    ["/api/core/payables", "approve"], ["/api/core/payables", "instruct"], ["/api/core/payables", "confirm"], ["/api/core/orders", "decide"], ["/api/core/payroll", "prepare"],
    ["/api/core/suppliers", "account"], ["/api/core/trips", "plan"], ["/api/core/stock", "decide"], ["/api/core/stock", "issue"], ["/api/core/hires", "certify"],
    ["/api/enter", "code"], ["/api/registry", "approve"], ["/api/ledger", "release"],
  ] as const) assert.equal(queueable(path, "POST", body(action)), false, `${path} ${action}`);
  assert.equal(queueable("/api/core/trips", "GET", body("deliver")), false);
  assert.equal(queueable("/api/core/trips", "POST", "not json"), false);
  for (const rule of Object.values(FIELD_FACTS)) for (const action of rule.actions) assert.ok(!/approve|decide|pay|release|certify|instruct/.test(action), action);
});

test("a change is kept only when we know who made it", () => {
  const store = memory();
  assert.equal(keep(store, "/api/core/trips", body("deliver")), false);
  as(store, "ceo");
  assert.equal(keep(store, "/api/core/trips", body("deliver", { trip: "t1" })), true);
  assert.equal(waiting(store).length, 1);
  assert.equal(waiting(store)[0].who, "ceo");
});

test("the waiting list is sent in order, once, and only for the person who is signed in", async () => {
  const store = memory();
  as(store, "chinedu");
  keep(store, "/api/core/orders", body("gate", { delivery: "d1" }), new Date(1000));
  keep(store, "/api/core/orders", body("count", { delivery: "d1", qty: 5 }), new Date(2000));
  as(store, "tunde");
  keep(store, "/api/core/stock", body("count", { item: "i1", qty: 9 }), new Date(3000));
  const calls: string[] = [];
  const send = async (url: string, b: string) => (calls.push(`${url}:${JSON.parse(b).action}`), { ok: true, status: 200 });

  assert.deepEqual(await flush(store, send, null), { sent: 0, refused: 0, left: 3 });
  assert.deepEqual(await flush(store, send, { id: "chinedu", company: "co-2" }), { sent: 0, refused: 0, left: 3 }, "another company's seat sends nothing");
  assert.deepEqual(await flush(store, send, { id: "chinedu", company: "co-1" }), { sent: 2, refused: 0, left: 1 });
  assert.deepEqual(calls, ["/api/core/orders:gate", "/api/core/orders:count"]);
  assert.deepEqual(await flush(store, send, { id: "chinedu", company: "co-1" }), { sent: 0, refused: 0, left: 1 }, "nothing is sent twice");
  assert.deepEqual(await flush(store, send, { id: "tunde", company: "co-1" }), { sent: 1, refused: 0, left: 0 });
});

test("a change the server refuses is shown with its reason, and a lost signal stops the sending without losing anything", async () => {
  const store = memory();
  as(store, "ibrahim");
  keep(store, "/api/core/trips", body("deliver", { trip: "t1" }), new Date(1000));
  keep(store, "/api/core/trips", body("deliver", { trip: "t2" }), new Date(2000));
  const me = { id: "ibrahim", company: "co-1" };
  const refuse = await flush(store, async () => ({ ok: false, status: 400, error: "That trip was already delivered." }), me);
  assert.deepEqual(refuse, { sent: 0, refused: 2, left: 0 });
  assert.equal(refusedList(store)[0].reason, "That trip was already delivered.");

  keep(store, "/api/core/trips", body("deliver", { trip: "t3" }), new Date(3000));
  assert.deepEqual(await flush(store, async () => { throw new Error("offline"); }, me), { sent: 0, refused: 0, left: 1 });
  assert.deepEqual(await flush(store, async () => ({ ok: false, status: 503 }), me), { sent: 0, refused: 0, left: 1 }, "a busy server keeps it");
  assert.deepEqual(await flush(store, async () => ({ ok: false, status: 401 }), me), { sent: 0, refused: 0, left: 1 }, "being signed out keeps it");
});
