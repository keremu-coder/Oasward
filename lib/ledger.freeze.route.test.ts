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
type Mode = "off" | "on" | "missing" | "down" | "lift_fails" | "set_fails" | "set_missing";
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
      if (mode === "set_fails" || mode === "down") throw new Error("database busy");
      if (mode === "set_missing") throw Object.assign(new Error("function does not exist"), { code: "42883" });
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


import { totp } from "./totp";
import { writeFileSync, mkdirSync } from "node:fs";

// ---- the freeze route: fresh six numbers, owner only, database first ----
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ owner: "a long synthetic phrase for the owner" }));
let secret = "";
async function enrolOwner() {
  const door = await import("./door.server");
  const begun = await door.beginSignIn("owner", "a long synthetic phrase for the owner", "owner-phone", "home");
  if ("error" in begun || begun.step !== "setup" || !begun.secret) throw new Error("owner factor setup did not start");
  const wait = decodeURIComponent(begun.cookie.match(/mavren-wait=([^;]+)/)?.[1] ?? "");
  const done = await door.finishSignIn(wait, totp(begun.secret));
  if ("error" in done) throw new Error("owner factor setup did not finish");
  secret = begun.secret;
}
async function freezePost(cookie: string, body: unknown, source = "10.1.1.1") {
  const { POST } = await import("../app/api/freeze/route");
  const response = await POST(new Request("http://127.0.0.1/api/freeze", { method: "POST", headers: { cookie, "content-type": "application/json", "x-forwarded-for": source }, body: JSON.stringify(body) }));
  return { status: response.status, body: (await response.json()) as { ok?: boolean; error?: string; frozen?: boolean; coverage?: string } };
}
async function stored(): Promise<boolean> {
  const { readLedger } = await import("./door.server");
  return Boolean((await readLedger(undefined)).frozen);
}
const told = () => log.filter((line) => line.includes("set_payment_freeze")).length;
const recorded = () => log.filter((line) => line.includes("record_security_attempt")).length;

test("freeze setup: the owner has six numbers", async () => { await enrolOwner(); assert.ok(secret); });

test("a signed-in owner session alone cannot freeze: no code, a wrong code and an expired code are all refused and nothing changes", async () => {
  mode = "off"; log.length = 0;
  const cookie = await ownerCookie();
  const none = await freezePost(cookie, { on: true });
  assert.equal(none.status, 401, JSON.stringify(none.body));
  const wrong = await freezePost(cookie, { on: true, code: "000000" === totp(secret) ? "111111" : "000000" });
  assert.equal(wrong.status, 401);
  const old = await freezePost(cookie, { on: true, code: totp(secret, Date.now() - 10 * 60 * 1000) });
  assert.equal(old.status, 401, "a code from ten minutes ago is expired");
  assert.equal(told(), 0, "the database was never told");
  assert.equal(await stored(), false, "the bill book was never changed");
  assert.ok(recorded() >= 1, "the refused attempts reach the security record");
});

test("a bill-book save cannot change the freeze, even for the owner, because that skips the six numbers", async () => {
  mode = "off"; log.length = 0;
  const out = await post(await ownerCookie(), (ledger) => ({ ...ledger, frozen: true }));
  assert.equal(out.status, 403, JSON.stringify(out.body));
  assert.match(String(out.body.error), /six numbers/);
  assert.equal(told(), 0);
  assert.equal(await stored(), false);
});

test("a real staff seat cannot freeze or lift, with no code, the owner's valid code, or a bill-book save", async () => {
  const door = await import("./door.server");
  const live = await door.liveSeat(decodeURIComponent((await staffCookie()).split("=")[1]));
  assert.equal(live?.role, "finance", "this is a real finance seat, not an unsigned one");
  for (const mode2 of ["off", "on"] as Mode[]) {
    mode = mode2; log.length = 0;
    const cookie = await staffCookie();
    assert.equal((await freezePost(cookie, { on: mode2 === "off" })).status, 403);
    assert.equal((await freezePost(cookie, { on: mode2 === "off", code: totp(secret) })).status, 403, "the owner's code does not make a staff seat an owner");
    assert.equal((await post(cookie, (ledger) => ({ ...ledger, frozen: mode2 === "off" }))).status, 403);
    assert.equal(told(), 0, "the database was never told");
  }
  assert.equal(await stored(), false);
  assert.ok(recorded() >= 1, "staff attempts are recorded");
});

test("every seat sees the database freeze state", async () => {
  mode = "on";
  const { GET } = await import("../app/api/ledger/route");
  const response = await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie: await staffCookie() } }));
  const body = (await response.json()) as { ledger: { frozen?: boolean }; freeze: string };
  assert.equal(body.freeze, "on");
  assert.equal(body.ledger.frozen, true);
});

test("FREEZE ON: if the database write fails, nothing is saved and no success is reported", async () => {
  for (const failure of ["set_fails", "down"] as Mode[]) {
    mode = failure; log.length = 0;
    const out = await freezePost(await ownerCookie(), { on: true, code: totp(secret) });
    assert.equal(out.status, 503, `${failure}: ${JSON.stringify(out.body)}`);
    assert.notEqual(out.body.ok, true);
    assert.match(String(out.body.error), /nothing was changed/i);
    assert.equal(await stored(), false, `${failure}: the bill book was not frozen`);
  }
});

test("migration 070 missing: the freeze is saved for the bill book only and the answer says so", async () => {
  mode = "set_missing";
  const out = await freezePost(await ownerCookie(), { on: true, code: totp(secret) });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.coverage, "bill_book_only", "never reported as database-backed");
  assert.equal(await stored(), true);
  mode = "missing";
  const { GET } = await import("../app/api/freeze/route");
  const state = (await (await GET(new Request("http://127.0.0.1/api/freeze", { headers: { cookie: await ownerCookie() } }))).json()) as { coverage: string; frozen: boolean };
  assert.equal(state.coverage, "bill_book_only");
  assert.equal(state.frozen, true);
});

test("FREEZE OFF: if the database write fails, the freeze stays on and no success is reported", async () => {
  mode = "lift_fails";
  const out = await freezePost(await ownerCookie(), { on: false, code: totp(secret) });
  assert.equal(out.status, 503, JSON.stringify(out.body));
  assert.notEqual(out.body.ok, true);
  assert.equal(await stored(), true, "the bill book is still frozen");
});

test("a successful freeze change tells the database first, then saves, and reports database coverage", async () => {
  mode = "off"; log.length = 0;
  const lift = await freezePost(await ownerCookie(), { on: false, code: totp(secret) });
  assert.equal(lift.status, 200, JSON.stringify(lift.body));
  assert.equal(lift.body.coverage, "database");
  assert.equal(await stored(), false);
  assert.equal(told(), 1);
  log.length = 0;
  const on = await freezePost(await ownerCookie(), { on: true, code: totp(secret) });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.frozen, true);
  assert.equal(await stored(), true);
  assert.equal(told(), 1);
});

test("repeated wrong codes lock the freeze control, and then even the right code is refused", async () => {
  mode = "off"; log.length = 0;
  const cookie = await ownerCookie();
  let locked = false;
  for (let i = 0; i < 12 && !locked; i += 1) {
    const out = await freezePost(cookie, { on: false, code: "123456" === totp(secret) ? "654321" : "123456" }, "10.9.9.9");
    locked = out.status === 429;
  }
  assert.ok(locked, "the control locked");
  const right = await freezePost(cookie, { on: false, code: totp(secret) }, "10.9.9.9");
  assert.equal(right.status, 429, "locked means locked, even for the right code");
  assert.equal(told(), 0);
  assert.equal(await stored(), true, "the freeze is still on");
});

test("a refused sample restore by a staff seat reaches the security record", async () => {
  mode = "off"; log.length = 0;
  const { PUT } = await import("../app/api/ledger/route");
  const response = await PUT(new Request("http://127.0.0.1/api/ledger", { method: "PUT", headers: { cookie: await staffCookie(), "content-type": "application/json", "x-forwarded-for": "10.2.2.2" }, body: "{}" }));
  assert.equal(response.status, 403);
  assert.ok(recorded() >= 1, "the refusal was recorded");
});
