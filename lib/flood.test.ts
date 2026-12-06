import assert from "node:assert/strict";
import { test } from "node:test";
import { floodGuard, resetFlood, sourceOf } from "./flood";
import { serial, useStore, type Store } from "./store";

const call = (ip: string, cookie = "", extra: Record<string, string> = {}) =>
  new Request("https://oasward.test/api/enter", { method: "POST", headers: { "x-real-ip": ip, ...(cookie ? { cookie } : {}), ...extra } });

test("a stranger gets 30 tries a minute from one address, then a 429 with a wait time", () => {
  resetFlood();
  const t = 1_000_000;
  for (let i = 0; i < 30; i++) assert.equal(floodGuard(call("203.0.113.5"), t + i), null);
  const blocked = floodGuard(call("203.0.113.5"), t + 40);
  assert.equal(blocked?.status, 429);
  assert.ok(Number(blocked?.headers.get("retry-after")) >= 1);
});

test("another address is not held back, and the minute resets", () => {
  resetFlood();
  const t = 2_000_000;
  for (let i = 0; i < 31; i++) floodGuard(call("203.0.113.6"), t);
  assert.equal(floodGuard(call("203.0.113.7"), t), null);
  assert.equal(floodGuard(call("203.0.113.6"), t + 61_000), null);
});

test("fake addresses added to x-forwarded-for do not buy new tries", () => {
  resetFlood();
  const t = 3_000_000;
  let blocked = 0;
  for (let i = 0; i < 40; i++) if (floodGuard(call("not-an-ip", "", { "x-forwarded-for": `10.0.0.${i}, 198.51.100.9` }), t)) blocked++;
  assert.equal(sourceOf(call("x", "", { "x-forwarded-for": "1.1.1.1, 198.51.100.9" })), sourceOf(call("x", "", { "x-forwarded-for": "9.9.9.9, 198.51.100.9" })));
  assert.equal(blocked, 10);
});

test("a signed-in seat has a larger allowance than a stranger, counted separately", () => {
  resetFlood();
  const t = 4_000_000;
  for (let i = 0; i < 31; i++) floodGuard(call("203.0.113.8"), t);
  for (let i = 0; i < 120; i++) assert.equal(floodGuard(call("203.0.113.8", "mavren-seat=abc"), t), null);
  assert.equal(floodGuard(call("203.0.113.8", "mavren-seat=abc"), t)?.status, 429);
});

test("a flood is refused before the shared record lease is ever taken", async () => {
  resetFlood();
  let leases = 0;
  const fake: Store = { get: async () => null, put: async () => undefined, critical: async (job) => { leases++; return job(); } };
  useStore(fake);
  const route = serial(async (_request: Request) => Response.json({ ok: true }));
  const statuses: number[] = [];
  for (let i = 0; i < 100; i++) statuses.push((await route(call("203.0.113.9"))).status);
  assert.equal(leases, 30);
  assert.equal(statuses.filter((s) => s === 429).length, 70);
});
