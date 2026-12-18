import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { mock, test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-holds-freeze-")));
process.env.MAVREN_SESSION_SECRET = "f".repeat(40);
process.env.MAVREN_DEVICE_CHECK = "relaxed";
process.env.OASWARD_CORE_URL = "postgres://test";
process.env.MAVREN_CORE_MIRROR = "on";
process.env.OASWARD_LICENSED = "yes";
delete process.env.MAVREN_STORE;

import { totp } from "./totp";

type Mode = "off" | "on" | "missing" | "down";
let mode: Mode = "off";
const log: string[] = [];
const attempts: unknown[][] = [];
const claimed = new Set<string>();
const HOLD = "11111111-1111-4111-8111-111111111111";
const fakeDb = {
  async query(text: string, values: unknown[] = []) {
    log.push(text.replace(/\s+/g, " ").slice(0, 70));
    if (text.includes("core.legacy_org")) return { rows: [{ org: { tenant_id: "00000000-0000-4000-8000-000000000001", owner_identity_id: "00000000-0000-4000-8000-000000000002" } }] };
    if (text.includes("payment_freeze_state")) {
      if (mode === "missing") throw Object.assign(new Error("function does not exist"), { code: "42883" });
      if (mode === "down") throw Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
      return { rows: [{ s: { frozen: mode === "on" } }] };
    }
    if (text.includes("claim_totp_step")) {
      const key = values.join(":");
      if (claimed.has(key)) return { rows: [{ won: false }] };
      claimed.add(key);
      return { rows: [{ won: true }] };
    }
    if (text.includes("from core.critical_holds")) return { rows: [{ id: HOLD, subject_ref: "p1", amount_minor: 500000, currency: "NGN", reason: "new bank account", state: "ACTIVE", created_at: "2026-12-16T10:00:00Z", release_after: null, supplier: "Acme", missing: [] }] };
    if (text.includes("record_step_up")) return { rows: [{ id: "00000000-0000-4000-8000-0000000000aa" }] };
    if (text.includes("record_security_attempt")) { attempts.push(values); return { rows: [{ written: true }] }; }
    if (false) return { rows: [{ written: true }] };
    if (text.includes("release_hold") || text.includes("finish_release")) return { rows: [{ result: { state: "RELEASED_BY_OWNER" } }] };
    return { rows: [{ result: {}, written: true }] };
  },
};
const fakePool = { ...fakeDb, async connect() { return { ...fakeDb, release() {} }; } };
const ownerCookie = async () => { const { seal } = await import("./door.server"); return `mavren-seat=${encodeURIComponent(seal("owner"))}`; };

let clock = Date.now();
mock.method(Date, "now", () => clock);
const freshCode = () => { clock += 31_000; return totp(secret, clock); };
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ owner: "a long synthetic phrase for the owner" }));
let secret = "";

async function setBillBook(frozen: boolean) {
  const door = await import("./door.server");
  await door.writeLedger({ ...(await door.readLedger(undefined)), frozen });
}
async function list() {
  const { GET } = await import("../app/api/core/holds/route");
  const response = await GET(new Request("http://127.0.0.1/api/core/holds", { headers: { cookie: await ownerCookie() } }));
  return { status: response.status, body: (await response.json()) as { holds?: unknown[]; freeze?: { state: string; releaseAllowed: boolean }; frozen?: unknown; error?: string } };
}
async function decide(decision: string, code = freshCode()) {
  const { POST } = await import("../app/api/core/holds/route");
  const response = await POST(new Request("http://127.0.0.1/api/core/holds", { method: "POST", headers: { cookie: await ownerCookie(), "content-type": "application/json", "x-forwarded-for": "10.2.2.2" }, body: JSON.stringify({ hold: HOLD, decision, reason: "checked by the owner today", key: `key-${clock}-${decision}`, code }) }));
  return { status: response.status, body: (await response.json()) as { ok?: boolean; error?: string; state?: string; freeze?: { state: string } } };
}
const touched = (word: string) => log.filter((line) => line.includes(word)).length;

test("setup: pool and owner six numbers", async () => {
  const { useCorePool } = await import("./core.server");
  useCorePool(fakePool as never);
  useCorePool(fakePool as never, "auth");
  const door = await import("./door.server");
  const begun = await door.beginSignIn("owner", "a long synthetic phrase for the owner", "owner-phone", "home");
  if ("error" in begun || begun.step !== "setup" || !begun.secret) throw new Error("owner factor setup did not start");
  const wait = decodeURIComponent(begun.cookie.match(/mavren-wait=([^;]+)/)?.[1] ?? "");
  const done = await door.finishSignIn(wait, totp(begun.secret));
  if ("error" in done) throw new Error("owner factor setup did not finish");
  secret = begun.secret;
});

const CASES: { name: string; mode: Mode | "not_used"; book: boolean; state: string; allowed: boolean }[] = [
  { name: "OFF", mode: "off", book: false, state: "OFF", allowed: true },
  { name: "ON", mode: "on", book: true, state: "ON", allowed: false },
  { name: "MISMATCH (database on, bill book off)", mode: "on", book: false, state: "MISMATCH", allowed: false },
  { name: "MISMATCH (database off, bill book on)", mode: "off", book: true, state: "MISMATCH", allowed: false },
  { name: "UNKNOWN (database did not answer)", mode: "down", book: false, state: "UNKNOWN", allowed: false },
  { name: "NOT_INSTALLED (migration 071 missing)", mode: "missing", book: false, state: "NOT_INSTALLED", allowed: false },
  { name: "NOT_USED, bill book off", mode: "not_used", book: false, state: "NOT_USED", allowed: true },
  { name: "NOT_USED, bill book on", mode: "not_used", book: true, state: "NOT_USED", allowed: false },
];

for (const c of CASES) {
  test(`API ${c.name}: reports an explicit status and no true/false "frozen"`, async () => {
    process.env.MAVREN_CORE_MIRROR = c.mode === "not_used" ? "off" : "on";
    mode = c.mode === "not_used" ? "off" : c.mode;
    await setBillBook(c.book);
    const out = await list();
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.freeze?.state, c.state);
    assert.equal(out.body.freeze?.releaseAllowed, c.allowed);
    assert.equal("frozen" in out.body, false, "the misleading Boolean is gone from the contract");
  });

  test(`release ${c.name}: ${c.allowed ? "can start" : "is refused before anything is called"}`, async () => {
    process.env.MAVREN_CORE_MIRROR = c.mode === "not_used" ? "off" : "on";
    mode = c.mode === "not_used" ? "off" : c.mode;
    await setBillBook(c.book);
    for (const decision of ["release", "finish"]) {
      log.length = 0;
      const out = await decide(decision);
      if (c.allowed) {
        assert.equal(out.status, 200, JSON.stringify(out.body));
        assert.ok(touched("release_hold") + touched("finish_release") >= 1);
      } else {
        assert.equal(out.status, 423, JSON.stringify(out.body));
        assert.equal(out.body.freeze?.state, c.state);
        assert.ok(String(out.body.error).length > 10);
        assert.equal(touched("release_hold") + touched("finish_release"), 0, "no release call reached the database");
        assert.equal(touched("claim_totp_step"), 0, "the six numbers were not spent");
      }
    }
  });

  test(`rejecting stays possible in ${c.name}`, async () => {
    process.env.MAVREN_CORE_MIRROR = c.mode === "not_used" ? "off" : "on";
    mode = c.mode === "not_used" ? "off" : c.mode;
    await setBillBook(c.book);
    const out = await decide("reject");
    assert.equal(out.status, 200, JSON.stringify(out.body));
  });
}

test("a refused release because of the freeze is recorded with its reason", async () => {
  process.env.MAVREN_CORE_MIRROR = "on";
  mode = "down";
  await setBillBook(false);
  log.length = 0;
  attempts.length = 0;
  await decide("release");
  assert.ok(touched("record_security_attempt") >= 1);
  assert.ok(attempts.some((row) => row.includes("freeze_unknown") && row.includes("hold.release_refused")), JSON.stringify(attempts));
});
