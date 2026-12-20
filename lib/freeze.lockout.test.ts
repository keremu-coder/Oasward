// OAS-004: wrong six numbers on other owner steps (bank, support access, held-payment release) must not lock the owner out of FREEZING payments.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-lockout-")));
process.env.MAVREN_SESSION_SECRET = "l".repeat(40);
process.env.MAVREN_ORIGIN = "https://door.example";
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

// Each proof needs a fresh six-number step, so this test keeps its own clock moving forward.
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const tick = (seconds = 120) => { skew += seconds * 1000; };

let secret = "";
let request: Request;
const wrong = "000000";

test("setup: an owner with working six numbers and a live seat", async () => {
  const d = await import("./door.server");
  const claimed = await d.claimOwner("yard-gate-19", "");
  assert.ok(!("error" in claimed) && claimed.secret);
  if ("error" in claimed || !claimed.secret) return;
  secret = claimed.secret;
  tick();
  const wait = decodeURIComponent(claimed.cookie.split(";")[0].slice("mavren-wait=".length));
  const finished = await d.finishSignIn(wait, totp(secret));
  assert.ok(!("error" in finished), "the six numbers are accepted and the factor is active");
  const seat = await d.issueSeat("owner");
  request = new Request("https://door.example/api/freeze", { headers: { cookie: `mavren-seat=${encodeURIComponent(seat)}` } });
  assert.ok(await d.liveSeat(seat));
});

test("wrong tries on the shared owner proof lock that proof, but NOT the freeze (ATTACK: they used to lock the freeze too)", async () => {
  const d = await import("./door.server");
  // Another owner step (bank, support access, held-payment release) is hit with wrong six numbers until it locks.
  let locked = false;
  for (let i = 0; i < 8 && !locked; i++) {
    const r = await d.confirmCompanyOwnerPhone(request, wrong);
    locked = "locked" in r && r.locked === true;
  }
  assert.ok(locked, "the shared proof is locked after repeated wrong tries");
  const stillLocked = await d.confirmCompanyOwnerPhone(request, totp(secret, Date.now()));
  assert.ok("error" in stillLocked && stillLocked.locked, "even the right six numbers wait out a lock on the shared proof (unchanged)");
  // Half a minute later is a new six-number step but still inside the one-minute lock. The shared proof is still locked...
  tick(30);
  const sharedNow = await d.confirmCompanyOwnerPhone(request, totp(secret, Date.now()));
  assert.ok("error" in sharedNow && sharedNow.locked, "the shared proof is still locked half a minute later");
  // ...but the freeze has its own bucket: the right six numbers freeze at once.
  const freeze = await d.confirmCompanyOwnerPhone(request, totp(secret, Date.now()), d.FREEZE_STEP);
  assert.deepEqual(freeze, { ok: true }, "the owner can still freeze payments while the shared proof is locked");
});

test("wrong tries on the freeze itself are slowed, but a lock on it never lasts more than a minute", async () => {
  const d = await import("./door.server");
  let lock: { error: string; locked?: boolean } | null = null;
  for (let i = 0; i < 12; i++) {
    const r = await d.confirmCompanyOwnerPhone(request, wrong, d.FREEZE_STEP);
    if ("locked" in r && r.locked) { lock = r; break; }
  }
  assert.ok(lock, "repeated wrong tries on the freeze do lock it (guessing stays slowed)");
  assert.match(lock!.error, /about 1 minute/, "and the lock is the shortest one");
  // Push the wrong tries far past what would reach the longer locks on the shared proof; the freeze lock must still be one minute.
  tick(61);
  for (let i = 0; i < 12; i++) await d.confirmCompanyOwnerPhone(request, wrong, d.FREEZE_STEP);
  const again = await d.confirmCompanyOwnerPhone(request, wrong, d.FREEZE_STEP);
  assert.match((again as { error: string }).error, /about 1 minute|do not match/, "never longer than a minute");
  tick(61);
  const freed = await d.confirmCompanyOwnerPhone(request, totp(secret, Date.now()), d.FREEZE_STEP);
  assert.deepEqual(freed, { ok: true }, "after a minute the owner can freeze again");
});

test("lifting the freeze stays on the strict shared lock (the dangerous direction is not loosened)", async () => {
  const { afterMiss, LOCK_MS, FREE_TRIES } = await import("./guard");
  let strikes = undefined as ReturnType<typeof afterMiss> | undefined;
  for (let i = 0; i < 40; i++) strikes = afterMiss(strikes, 1_000, FREE_TRIES);
  assert.equal(strikes!.until - 1_000, LOCK_MS[LOCK_MS.length - 1], "the shared proof still climbs to the full hour");
  let gentle = undefined as ReturnType<typeof afterMiss> | undefined;
  for (let i = 0; i < 40; i++) gentle = afterMiss(gentle, 1_000, FREE_TRIES, 1);
  assert.equal(gentle!.until - 1_000, LOCK_MS[0], "the freeze proof never goes past the first lock");
});
