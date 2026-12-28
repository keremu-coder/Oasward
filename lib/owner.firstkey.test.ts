// First passkey of the owner. Attacker model: someone who has the owner code AND the current six numbers (the phone factor), and nothing else.
// Without a second proof they could register their own device and become the owner. Each attack here fails now; none touches the honest route.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SoftKey } from "./softkey.testkit";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-firstkey-")));
process.env.MAVREN_SESSION_SECRET = "f".repeat(40);
process.env.MAVREN_ORIGIN = "https://door.example";
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;
delete process.env.MAVREN_DEVICE_CHECK;
const ORIGIN = "https://door.example";
const RP = "door.example";
const CODE = "yard-gate-19";

const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const tick = (seconds = 120) => { skew += seconds * 1000; };

const cookieOf = (setCookie: string) => setCookie.split(";")[0];
const asRequest = (...cookies: string[]) => new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: cookies.join("; ") } });
const seatIn = (cookies: string[]) => cookies.find((item) => item.startsWith("mavren-seat="));

type Door = typeof import("./door.server");
const door = (): Promise<Door> => import("./door.server");

let secret = "";
let spare: string[] = [];

/** Code + six numbers: the attacker's whole kit. Returns the pass that leads to the face-setup step. */
async function attackerPass(): Promise<string> {
  const d = await door();
  tick();
  const begun = await d.beginSignIn("owner", CODE, "elsewhere");
  if ("error" in begun || (begun.step !== "factor" && begun.step !== "setup")) throw new Error(`begin: ${JSON.stringify(begun)}`);
  const token = decodeURIComponent(cookieOf(begun.cookie).slice("mavren-wait=".length));
  const done = await d.finishSignIn(token, totp(secret));
  if ("error" in done || !("step" in done)) throw new Error(`finish: ${JSON.stringify(done)}`);
  return cookieOf(done.cookies[0]);
}

async function challengeFor(wait: string): Promise<{ challenge: string; wait: string }> {
  const d = await door();
  const options = await d.faceOptions(asRequest(wait));
  if ("error" in options) throw new Error(options.error);
  return { challenge: (options.options as { challenge: string }).challenge, wait: cookieOf(options.cookie) };
}

async function tryRegister(wait: string, key: SoftKey, proof: string, verified = true) {
  const d = await door();
  const opt = await challengeFor(wait);
  return d.faceCheck(asRequest(opt.wait), key.register(opt.challenge, ORIGIN, RP, verified) as never, true, false, proof);
}

test("setup: the owner is claimed; the owner holds the paper spare codes", async () => {
  const d = await door();
  const claimed = await d.claimOwner(CODE, "");
  assert.ok(!("error" in claimed) && claimed.secret && claimed.backups);
  if ("error" in claimed || !claimed.secret || !claimed.backups) return;
  secret = claimed.secret;
  spare = claimed.backups;
  tick();
  const token = decodeURIComponent(cookieOf(claimed.cookie).slice("mavren-wait=".length));
  const finished = await d.finishSignIn(token, totp(secret));
  assert.ok(!("error" in finished) && "step" in finished && finished.step === "face-setup");
});

test("ATTACK: code + six numbers + their own verified passkey, no second proof, is refused and no key is stored", async () => {
  const d = await door();
  const attacker = new SoftKey();
  const wait = await attackerPass();
  for (const proof of ["", "   ", CODE, totp(secret), "not-a-spare-code"]) {
    const r = await tryRegister(wait, attacker, proof);
    assert.ok("error" in r, `proof ${JSON.stringify(proof)} must not register the first device`);
    assert.equal("cookies" in r ? seatIn((r as { cookies: string[] }).cookies) : undefined, undefined, "and no owner seat is issued");
  }
  // Nothing was registered: a later honest step is still the setup step, not a sign-in step.
  const opt = await d.faceOptions(asRequest(await attackerPass()));
  assert.ok(!("error" in opt) && opt.step === "face-setup", "still no owner device on the door");
});

test("ATTACK: guessing spare codes is limited, and the limit fades so the real owner is not locked out for good", async () => {
  const wait = await attackerPass();
  const attacker = new SoftKey();
  let locked = false;
  for (let i = 0; i < 40 && !locked; i++) {
    const r = await tryRegister(wait, attacker, `AAAAA-${String(i).padStart(5, "0")}`);
    assert.ok("error" in r);
    locked = Boolean("locked" in r && r.locked);
  }
  assert.ok(locked, "repeated wrong proofs lock the first-device step");
  // Even the true spare code is refused while locked.
  const during = await tryRegister(wait, new SoftKey(), spare[1]);
  assert.ok("error" in during && "locked" in during && during.locked, "locked means locked");
  tick(24 * 3600);
  const wait2 = await attackerPass();
  const after = await tryRegister(wait2, new SoftKey(), "AAAAA-99999");
  assert.ok("error" in after && !("locked" in after && after.locked), "the lock fades with time (it is a pause, not a permanent lockout)");
});

const rival = new SoftKey();
const owner = new SoftKey();
let winnerKey: SoftKey = owner;
// Which spare code each device used in the race below. Which device wins is decided by timing, so the tests after it must follow the winner.
let winnerSpare = "";
let loserSpare = "";

test("a device that fails the face check does not use up the spare code", async () => {
  tick(24 * 3600);
  const wait = await attackerPass();
  const nope = await tryRegister(wait, new SoftKey(), spare[2], false);
  assert.ok("error" in nope, "registration without user verification is refused in strict mode");
  // spare[2] is still good: it is used for the registration in the next test.
});

test("RACE: two devices holding a face-setup pass register at once, both with a valid proof; exactly one becomes the owner's device, the other is told one is already registered", async () => {
  const d = await door();
  tick(24 * 3600);
  const waitA = await attackerPass();
  const waitB = await attackerPass();
  const a = await challengeFor(waitA);
  const b = await challengeFor(waitB);
  const [ra, rb] = await Promise.all([
    d.faceCheck(asRequest(a.wait), owner.register(a.challenge, ORIGIN, RP, true) as never, true, false, spare[2]),
    d.faceCheck(asRequest(b.wait), rival.register(b.challenge, ORIGIN, RP, true) as never, true, false, spare[4]),
  ]);
  const winners = [ra, rb].filter((r) => !("error" in r));
  assert.equal(winners.length, 1, `exactly one registration lands: ${JSON.stringify([ra, rb])}`);
  const loser = [ra, rb].find((r) => "error" in r) as { error: string };
  assert.match(loser.error, /already registered/);
  // From now on the door asks for the registered device, and only the winner's key opens it.
  const wait = await attackerPass();
  const opt = await challengeFor(wait);
  winnerKey = "error" in ra ? rival : owner;
  winnerSpare = "error" in ra ? spare[4] : spare[2];
  loserSpare = "error" in ra ? spare[2] : spare[4];
  const loserKey = "error" in ra ? owner : rival;
  const bad = await d.faceCheck(asRequest(opt.wait), loserKey.assert(opt.challenge, ORIGIN, RP, true) as never, false);
  assert.ok("error" in bad, "the device that lost the race does not open the owner seat");
  const wait2 = await attackerPass();
  const opt2 = await challengeFor(wait2);
  const good = await d.faceCheck(asRequest(opt2.wait), winnerKey.assert(opt2.challenge, ORIGIN, RP, true) as never, false);
  assert.ok(!("error" in good) && seatIn(good.cookies), "the winner opens it");
});

test("a spare code used for the first device is gone: it no longer serves recovery, while an unused one still does", async () => {
  const d = await door();
  const recoverWith = async (code: string) => {
    const ro = await d.recoverOptions(asRequest());
    if ("error" in ro) throw new Error(ro.error);
    const challenge = (ro.options as { challenge: string }).challenge;
    return d.recoverSeat(asRequest(cookieOf(ro.cookie)), winnerKey.assert(challenge, ORIGIN, RP, true) as never, code, "marsh-lantern-73");
  };
  const used = await recoverWith(winnerSpare);
  assert.ok("error" in used && /already used/.test(used.error), `the winner's spare code was consumed by the registration: ${JSON.stringify(used)}`);
  // The device that lost the race failed before anything was used up, so its spare code is still good. (One successful recovery only: it issues a new
  // set of paper codes, which retires the old ones, so a second recovery with an old code would rightly fail.)
  const fresh = await recoverWith(loserSpare);
  assert.ok(!("error" in fresh), `an unused spare code still recovers the seat (the recovery route is intact): ${JSON.stringify(fresh)}`);
});
