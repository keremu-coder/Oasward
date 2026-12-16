import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-ledger-freeze-")));
process.env.MAVREN_SESSION_SECRET = "f".repeat(40);
process.env.MAVREN_DEVICE_CHECK = "relaxed";
process.env.OASWARD_CORE_URL = "postgres://test";
process.env.MAVREN_CORE_MIRROR = "on";
process.env.OASWARD_LICENSED = "yes";
delete process.env.MAVREN_STORE;

// A stand-in for the core database. It answers the few calls the bill-book route makes.
type Mode = "off" | "on" | "missing" | "down" | "lift_fails";
let mode: Mode = "off";
const log: string[] = [];
const fakeDb = {
  async query(text: string, values: unknown[] = []) {
    log.push(text.replace(/\s+/g, " ").slice(0, 60));
    if (text.includes("core.legacy_org")) return { rows: [{ org: { tenant_id: "00000000-0000-4000-8000-000000000001", owner_identity_id: "00000000-0000-4000-8000-000000000002" } }] };
    if (text.includes("payment_freeze_state")) {
      if (mode === "missing") throw Object.assign(new Error("function does not exist"), { code: "42883" });
      if (mode === "down") throw Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
      return { rows: [{ s: { frozen: mode === "on" || mode === "lift_fails" } }] };
    }
    if (text.includes("set_payment_freeze")) {
      if (mode === "lift_fails" && values[2] === false) throw new Error("database busy");
      return { rows: [{ r: {} }] };
    }
    return { rows: [{ result: {}, written: true }] };
  },
};
const fakePool = { ...fakeDb, async connect() { return { ...fakeDb, release() {} }; } };

const ownerCookie = async () => { const { seal } = await import("./door.server"); return `mavren-seat=${encodeURIComponent(seal("owner"))}`; };
const staffCookie = async () => { const { seal } = await import("./door.server"); return `mavren-seat=${encodeURIComponent(seal("amaka"))}`; };

async function post(cookie: string, change: (ledger: Record<string, unknown>) => Record<string, unknown>) {
  const { POST, GET } = await import("../app/api/ledger/route");
  const got = await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie } }));
  const body = (await got.json()) as { ledger: Record<string, unknown> };
  const response = await POST(new Request("http://127.0.0.1/api/ledger", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(change(body.ledger)) }));
  return { status: response.status, body: (await response.json()) as { error?: string; ledger?: { frozen?: boolean } } };
}

test("a bill release is refused while the database freeze is on, even though the bill-book flag is off", async () => {
  const { useCorePool } = await import("../lib/core.server");
  useCorePool(fakePool as never);
  const { listedPayments } = await import("./ledger");
  const id = listedPayments()[0].id;
  mode = "on";
  const cookie = await ownerCookie();
  const out = await post(cookie, (ledger) => ({ ...ledger, released: { ...(ledger.released as object), [id]: { at: "2026-12-16", by: "chairman", override: false, reason: "paying it" } } }));
  assert.equal(out.status, 403, JSON.stringify(out.body));
  assert.match(String(out.body.error), /frozen|freeze/i);
});

test("if the freeze cannot be checked, no release goes through", async () => {
  const { listedPayments } = await import("./ledger");
  const id = listedPayments()[0].id;
  mode = "down";
  const out = await post(await ownerCookie(), (ledger) => ({ ...ledger, released: { ...(ledger.released as object), [id]: { at: "2026-12-16", by: "chairman", override: false, reason: "paying it" } } }));
  assert.equal(out.status, 503);
  assert.match(String(out.body.error), /could not be checked/);
});

test("before migration 070 is applied the bill-book freeze alone applies, and it is not reported as database-backed", async () => {
  mode = "missing";
  const { GET } = await import("../app/api/ledger/route");
  const response = await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie: await ownerCookie() } }));
  const body = (await response.json()) as { freeze: string };
  assert.equal(body.freeze, "not_installed");
});

test("the screens show the database freeze, and a staff seat cannot lift or set it", async () => {
  mode = "on";
  const { GET } = await import("../app/api/ledger/route");
  const response = await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie: await staffCookie() } }));
  const body = (await response.json()) as { ledger: { frozen?: boolean }; freeze: string };
  assert.equal(body.freeze, "on");
  assert.equal(body.ledger.frozen, true, "every seat sees the same state");
  const lift = await post(await staffCookie(), (ledger) => ({ ...ledger, frozen: false }));
  assert.equal(lift.status, 403, "a finance seat cannot lift it");
  mode = "off";
  const set = await post(await staffCookie(), (ledger) => ({ ...ledger, frozen: true }));
  assert.equal(set.status, 403, "a finance seat cannot set it");
});

test("the owner lifting the freeze is refused if the database cannot be told", async () => {
  mode = "lift_fails";
  const out = await post(await ownerCookie(), (ledger) => ({ ...ledger, frozen: false }));
  assert.equal(out.status, 503, JSON.stringify(out.body));
  assert.match(String(out.body.error), /nothing was changed/i);
});

test("the owner freezing switches the database freeze too", async () => {
  mode = "off";
  log.length = 0;
  const out = await post(await ownerCookie(), (ledger) => ({ ...ledger, frozen: true }));
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.ok(log.some((line) => line.includes("set_payment_freeze")), "the database was told");
});
