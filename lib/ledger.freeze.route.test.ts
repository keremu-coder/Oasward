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
type Mode = "off" | "on" | "missing" | "down" | "lift_fails" | "set_fails" | "set_missing" | "claim_down" | "record_fails";
const claimed = new Set<string>();
let recordWrites = 0;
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
    if (text.includes("claim_totp_step")) {
      if (mode === "claim_down" || mode === "down") throw Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
      const key = values.join(":");
      if (claimed.has(key)) return { rows: [{ won: false }] };
      claimed.add(key);
      return { rows: [{ won: true }] };
    }
    if (text.includes("record_step_up_for")) {
      if (mode === "set_missing") throw Object.assign(new Error("function does not exist"), { code: "42883" });
      if (mode === "set_fails" || mode === "down") throw new Error("database busy");
      return { rows: [{ id: "00000000-0000-4000-8000-0000000000aa" }] };
    }
    if (text.includes("record_security_attempt")) {
      if (mode === "record_fails") throw new Error("security record write failed");
      recordWrites += 1;
      return { rows: [{ written: true }] };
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
  useCorePool(fakePool as never, "auth");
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

test("before migration 071 is applied the bill-book freeze alone applies, and it is not reported as database-backed", async () => {
  mode = "missing";
  const { GET } = await import("../app/api/ledger/route");
  const response = await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie: await ownerCookie() } }));
  const body = (await response.json()) as { freeze: string };
  assert.equal(body.freeze, "not_installed");
});


import { totp } from "./totp";
import { mock } from "node:test";
let clock = Date.now();
mock.method(Date, "now", () => clock);
/** A code from a new 30-second step, as an owner reading their phone again would see. */
const freshCode = () => { clock += 31_000; return totp(secret, clock); };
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
    assert.equal((await freezePost(cookie, { on: mode2 === "off", code: freshCode() })).status, 403, "the owner's code does not make a staff seat an owner");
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
  mode = "set_fails"; log.length = 0;
  const out = await freezePost(await ownerCookie(), { on: true, code: freshCode() });
  assert.equal(out.status, 503, JSON.stringify(out.body));
  assert.notEqual(out.body.ok, true);
  assert.match(String(out.body.error), /nothing was changed/i);
  assert.equal(await stored(), false, "the bill book was not frozen");
});

test("the database down: the six numbers cannot be checked, so the answer is a refusal and nothing changes", async () => {
  mode = "down"; log.length = 0;
  const out = await freezePost(await ownerCookie(), { on: true, code: freshCode() });
  assert.equal(out.status, 401, JSON.stringify(out.body));
  assert.match(String(out.body.error), /could not be checked/i);
  assert.equal(await stored(), false);
  assert.equal(told(), 0);
});

test("migration 071 missing: the freeze is saved for the bill book only and the answer says so", async () => {
  mode = "set_missing";
  const out = await freezePost(await ownerCookie(), { on: true, code: freshCode() });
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
  const out = await freezePost(await ownerCookie(), { on: false, code: freshCode() });
  assert.equal(out.status, 503, JSON.stringify(out.body));
  assert.notEqual(out.body.ok, true);
  assert.equal(await stored(), true, "the bill book is still frozen");
});

test("a successful freeze change tells the database first, then saves, and reports database coverage", async () => {
  mode = "off"; log.length = 0;
  const lift = await freezePost(await ownerCookie(), { on: false, code: freshCode() });
  assert.equal(lift.status, 200, JSON.stringify(lift.body));
  assert.equal(lift.body.coverage, "database");
  assert.equal(await stored(), false);
  assert.equal(told(), 1);
  log.length = 0;
  const on = await freezePost(await ownerCookie(), { on: true, code: freshCode() });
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
  const right = await freezePost(cookie, { on: false, code: freshCode() }, "10.9.9.9");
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

// ---- replay, status, mismatch, recording failure ----
async function setBill(frozen: boolean) {
  const { readLedger, writeLedger } = await import("./door.server");
  await writeLedger({ ...(await readLedger(undefined)), frozen }, undefined);
}
async function freezeGet(cookie: string) {
  const { GET } = await import("../app/api/freeze/route");
  const response = await GET(new Request("http://127.0.0.1/api/freeze", { headers: { cookie } }));
  return (await response.json()) as { status: string; frozen: boolean; coverage: string; database: string; billBook: boolean };
}

test("one correct code cannot approve two protected operations: not on the same route, and not on a different route", async () => {
  mode = "off"; log.length = 0; await setBill(false);
  const cookie = await ownerCookie();
  const code = freshCode();
  const first = await freezePost(cookie, { on: true, code });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(told(), 1);
  const again = await freezePost(cookie, { on: false, code });
  assert.equal(again.status, 401, "the same numbers cannot lift what they just froze");
  assert.match(String(again.body.error), /already used/i);
  // a different route that asks for the owner's six numbers: the alert-address check
  const door = await import("./door.server");
  const other = await door.confirmCompanyOwnerPhone(new Request("http://127.0.0.1/x", { headers: { cookie, "x-forwarded-for": "10.3.3.3" } }), code);
  assert.ok("error" in other && /already used/i.test(other.error), "a second route refuses the same numbers too");
  assert.equal(told(), 1, "the database was changed once");
  await setBill(false); mode = "off";
  await freezePost(cookie, { on: false, code: freshCode() }); // tidy: lift with a fresh code
});

test("a second application instance cannot reuse the numbers: the claim lives in the database, not in the process", async () => {
  mode = "off"; await setBill(false);
  const { forgetLocalClaims } = await import("./totpclaim.server");
  const cookie = await ownerCookie();
  const code = freshCode();
  assert.equal((await freezePost(cookie, { on: true, code })).status, 200);
  forgetLocalClaims(); // as if this request reached another instance that has never seen the code
  const replay = await freezePost(cookie, { on: false, code });
  assert.equal(replay.status, 401, JSON.stringify(replay.body));
  assert.match(String(replay.body.error), /already used/i);
  mode = "off"; await freezePost(cookie, { on: false, code: freshCode() });
});

test("the freeze status is UNKNOWN when the database cannot be asked, never off", async () => {
  mode = "down"; await setBill(false);
  const cookie = await ownerCookie();
  const status = await freezeGet(cookie);
  assert.equal(status.status, "unknown");
  assert.equal(status.frozen, true, "releases are refused while it is unknown");
  assert.equal(status.coverage, "unknown");
  const { GET, POST } = await import("../app/api/ledger/route");
  const body = (await (await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie } }))).json()) as { ledger: { frozen?: boolean; freezeNote?: string } };
  assert.equal(body.ledger.freezeNote, "unknown", "the book is told it could not be checked");
  assert.ok(body.ledger.frozen !== true, "it is not shown as frozen, and not as off either: the note says unknown");
  // and a release is refused, not allowed
  const { listedPayments } = await import("./ledger");
  const id = listedPayments()[0].id;
  const refused = await POST(new Request("http://127.0.0.1/api/ledger", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ ...body.ledger, released: { [id]: { at: "2026-12-17", by: "chairman", override: false, reason: "x" } } }) }));
  assert.equal(refused.status, 503);
});

test("bill-book and database freezes that disagree are shown as a mismatch, treated as frozen, and never silently synchronised", async () => {
  const cookie = await ownerCookie();
  for (const [db, book] of [["on", false], ["off", true]] as const) {
    mode = db; await setBill(book); log.length = 0;
    const status = await freezeGet(cookie);
    assert.equal(status.status, "mismatch", `database ${db}, bill book ${book}`);
    assert.equal(status.frozen, true);
    // an ordinary save from the owner neither writes the database freeze nor changes the bill-book flag
    const { GET, POST } = await import("../app/api/ledger/route");
    const got = (await (await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie } }))).json()) as { ledger: Record<string, unknown> };
    assert.equal(got.ledger.freezeNote, "mismatch");
    const saved = await POST(new Request("http://127.0.0.1/api/ledger", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(got.ledger) }));
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal(told(), 0, "nothing told the database to change");
    assert.equal(await stored(), book, "the bill-book flag kept exactly its own value");
  }
  // the owner resolves it with fresh numbers: freezing everywhere writes both
  mode = "on"; await setBill(false);
  const fixed = await freezePost(cookie, { on: true, code: freshCode() });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal(await stored(), true);
  mode = "off"; await setBill(false);
});

test("a freeze set only in the old bill book is not copied into the database by any ledger request", async () => {
  mode = "off"; await setBill(true); log.length = 0;
  const cookie = await ownerCookie();
  const { GET, POST } = await import("../app/api/ledger/route");
  const got = (await (await GET(new Request("http://127.0.0.1/api/ledger", { headers: { cookie } }))).json()) as { ledger: Record<string, unknown> };
  await POST(new Request("http://127.0.0.1/api/ledger", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(got.ledger) }));
  assert.equal(told(), 0, "the database freeze was never switched on by a ledger request");
  await setBill(false);
});

test("a security record that cannot be written never turns a refusal into success, and the loss is counted and logged", async () => {
  mode = "record_fails";
  const { recordHealth } = await import("./securityaudit.server");
  const before = recordHealth.lost;
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  try {
    const staff = await freezePost(await staffCookie(), { on: true, code: freshCode() });
    assert.equal(staff.status, 403, "still refused");
    const wrong = await freezePost(await ownerCookie(), { on: true, code: "000000" });
    assert.equal(wrong.status, 401, "still refused");
  } finally { console.error = original; }
  assert.ok(recordHealth.lost >= before + 2, "both lost records were counted");
  assert.ok(lines.some((line) => line.includes("security_audit_failed")), "the loss was logged");
  assert.equal(await stored(), false);
});
