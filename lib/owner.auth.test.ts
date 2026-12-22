// Owner authentication. Each attack below was written first and run against main (d8409c8) to show it succeeded there; the same test is the proof that the fix stops it.
// Real P-256 signatures from a software passkey (softkey.testkit.ts) run through the server's real WebAuthn checks.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SoftKey } from "./softkey.testkit";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-ownerauth-")));
process.env.MAVREN_SESSION_SECRET = "o".repeat(40);
process.env.MAVREN_ORIGIN = "https://door.example";
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;
delete process.env.MAVREN_DEVICE_CHECK;
const ORIGIN = "https://door.example";
const RP = "door.example";
const CODE = "yard-gate-19";

// Each sign-in needs a fresh six-number step, so the test keeps its own clock moving forward.
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const tick = (seconds = 120) => { skew += seconds * 1000; };

const cookieOf = (setCookie: string) => setCookie.split(";")[0];
const asRequest = (...cookies: string[]) => new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: cookies.join("; ") } });
const seatIn = (cookies: string[]) => cookies.find((item) => item.startsWith("mavren-seat="));

let secret = "";
let spare: string[] = [];
const phone = new SoftKey();

type Door = typeof import("./door.server");
const door = (): Promise<Door> => import("./door.server");

async function reachFaceStep(): Promise<{ wait: string; step: string }> {
  const d = await door();
  tick();
  const begun = await d.beginSignIn("owner", CODE, "house");
  assert.ok(!("error" in begun) && begun.step === "factor", `begin: ${JSON.stringify(begun)}`);
  if ("error" in begun || begun.step !== "factor") throw new Error("no factor step");
  const token = decodeURIComponent(cookieOf(begun.cookie).slice("mavren-wait=".length));
  const done = await d.finishSignIn(token, totp(secret));
  assert.ok(!("error" in done) && "step" in done, `finish: ${JSON.stringify(done)}`);
  if ("error" in done || !("step" in done)) throw new Error("no face step");
  return { wait: cookieOf(done.cookies[0]), step: done.step };
}

async function challengeFor(wait: string): Promise<{ challenge: string; wait: string; step: string }> {
  const d = await door();
  const options = await d.faceOptions(asRequest(wait));
  assert.ok(!("error" in options), `options: ${JSON.stringify(options)}`);
  if ("error" in options) throw new Error("no options");
  return { challenge: (options.options as { challenge: string }).challenge, wait: cookieOf(options.cookie), step: options.step };
}

test("setup: the owner is claimed and reaches the face-setup step with the code and six numbers alone", async () => {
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
  if ("error" in finished || !("step" in finished)) return;
  assert.equal(finished.canSkip, false);
  // ATTACK 1 (OAS-2026-001, registration): the attacker has the code and the six numbers and registers a passkey that never checked a person.
  const opt = await challengeFor(cookieOf(finished.cookies[0]));
  const bad = await d.faceCheck(asRequest(opt.wait), phone.register(opt.challenge, ORIGIN, RP, false) as never, false);
  assert.ok("error" in bad, "a passkey registered without user verification must be refused in strict mode");
  assert.equal(seatIn((bad as never as { cookies?: string[] }).cookies ?? []), undefined, "and no owner seat is issued");
  // The honest owner registers with a face or fingerprint (user verified) and gets in.
  const opt2 = await challengeFor(cookieOf(finished.cookies[0]));
  const ok = await d.faceCheck(asRequest(opt2.wait), phone.register(opt2.challenge, ORIGIN, RP, true) as never, true, false, spare[7]);
  assert.ok(!("error" in ok), `verified registration: ${JSON.stringify(ok)}`);
});

test("strict: a valid signature from the registered passkey that did NOT verify the person is refused (OAS-2026-001)", async () => {
  const d = await door();
  const { wait } = await reachFaceStep();
  const opt = await challengeFor(wait);
  assert.equal(opt.step, "face");
  const noPerson = await d.faceCheck(asRequest(opt.wait), phone.assert(opt.challenge, ORIGIN, RP, false) as never, false);
  assert.ok("error" in noPerson, "possession of the key without a face or fingerprint must not open the owner seat");
  // The same attack on the second try needs a new challenge: the refused one is spent, so it cannot be retried with a flag flipped.
  const retry = await d.faceCheck(asRequest(opt.wait), phone.assert(opt.challenge, ORIGIN, RP, true) as never, false);
  assert.ok("error" in retry, "a spent challenge cannot be answered again");
  // Prevention is not a blanket refusal: a verified answer opens the door.
  const { wait: wait2 } = await reachFaceStep();
  const opt2 = await challengeFor(wait2);
  const yes = await d.faceCheck(asRequest(opt2.wait), phone.assert(opt2.challenge, ORIGIN, RP, true) as never, false);
  assert.ok(!("error" in yes) && seatIn(yes.cookies), "a user-verified answer from the registered passkey opens the seat");
});

test("strict: an answer from a passkey that is not the registered one is refused, even with user verification", async () => {
  const d = await door();
  const stranger = new SoftKey();
  const { wait } = await reachFaceStep();
  const opt = await challengeFor(wait);
  const r = await d.faceCheck(asRequest(opt.wait), stranger.assert(opt.challenge, ORIGIN, RP, true) as never, false);
  assert.ok("error" in r && /not the one you registered/.test(r.error));
});

test("strict: code + six numbers and Skip are refused (the stolen-code case)", async () => {
  const d = await door();
  const { wait } = await reachFaceStep();
  const skipped = await d.faceCheck(asRequest(wait), {} as never, false, true);
  assert.ok("error" in skipped, "skip is refused");
  const empty = await d.faceCheck(asRequest(wait), {} as never, false, false);
  assert.ok("error" in empty, "no answer at all is refused");
});

test("relaxed mode (older phones): Skip no longer gives the owner seat (OAS-2026-002)", async () => {
  process.env.MAVREN_DEVICE_CHECK = "relaxed";
  try {
    const d = await door();
    const { wait } = await reachFaceStep();
    const skipped = await d.faceCheck(asRequest(wait), {} as never, false, true);
    assert.ok("error" in skipped, "with only the code and the six numbers, relaxed mode must not open the owner seat");
    const opt = await d.faceOptions(asRequest(wait));
    assert.ok(!("error" in opt) && opt.canSkip === false, "the screen is never told to offer Skip");
    // Relaxed still needs the registered passkey: a stranger's key and a missing answer are refused.
    const stranger = new SoftKey();
    const o2 = await challengeFor(wait);
    const r = await d.faceCheck(asRequest(o2.wait), stranger.assert(o2.challenge, ORIGIN, RP, false) as never, false);
    assert.ok("error" in r, "relaxed mode still needs the registered passkey");
    // Compatibility: the registered phone whose face check is broken (no user verification) can still sign in while relaxed.
    const { wait: w3 } = await reachFaceStep();
    const o3 = await challengeFor(w3);
    const legacy = await d.faceCheck(asRequest(o3.wait), phone.assert(o3.challenge, ORIGIN, RP, false) as never, false);
    assert.ok(!("error" in legacy) && seatIn(legacy.cookies), "documented compatibility: registered passkey without user verification is accepted only in relaxed mode");
  } finally {
    delete process.env.MAVREN_DEVICE_CHECK;
  }
});

test("the owner's seat lasts hours, not days", async () => {
  const d = await door();
  const owner = await d.issueSeat("owner");
  const body = JSON.parse(Buffer.from(owner.split(".")[0], "base64url").toString()) as { exp: number };
  const lifeHours = (body.exp - Date.now()) / 3_600_000;
  assert.ok(lifeHours > 11 && lifeHours <= 12.01, `owner seat life ${lifeHours}h`);
});

test("session revocation: replacing the away device ends other sign-ins; the replacing sign-in continues", async () => {
  const d = await door();
  const { wait } = await reachFaceStep();
  const opt = await challengeFor(wait);
  const signed = await d.faceCheck(asRequest(opt.wait), phone.assert(opt.challenge, ORIGIN, RP, true) as never, false);
  assert.ok(!("error" in signed));
  if ("error" in signed) return;
  const seatA = cookieOf(seatIn(signed.cookies) as string);
  const awayDevice1 = new SoftKey();
  const awayDevice2 = new SoftKey();

  async function addAway(seat: string, device: SoftKey) {
    const ao = await d.awayOptions(asRequest(seat));
    assert.ok(!("error" in ao), `awayOptions ${JSON.stringify(ao)}`);
    if ("error" in ao) throw new Error("away options");
    const challenge = (ao.options as { challenge: string }).challenge;
    return d.awaySave(asRequest(seat, cookieOf(ao.cookie)), device.register(challenge, ORIGIN, RP, true) as never);
  }
  const first = await addAway(seatA, awayDevice1);
  assert.ok(!("error" in first) && !first.seat, "a first away device adds a key and ends nothing");
  assert.ok(await d.liveSeat(decodeURIComponent(seatA.slice("mavren-seat=".length))), "the sign-in is still live after the first add");

  const second = await addAway(seatA, awayDevice2);
  assert.ok(!("error" in second) && second.seat, "replacing it returns a fresh seat for this sign-in");
  if ("error" in second || !second.seat) return;
  assert.equal(await d.liveSeat(decodeURIComponent(seatA.slice("mavren-seat=".length))), null, "the old sign-in is ended");
  assert.ok(await d.liveSeat(decodeURIComponent(cookieOf(second.seat).slice("mavren-seat=".length))), "the new seat works");
});

test("session revocation: recovering the owner seat with a device and a spare code ends every earlier sign-in", async () => {
  const d = await door();
  // Register the home key on this phone and sign in, as the attacker or the owner would have done earlier.
  const { wait } = await reachFaceStep();
  const o = await challengeFor(wait);
  const signed = await d.faceCheck(asRequest(o.wait), phone.assert(o.challenge, ORIGIN, RP, true) as never, false);
  assert.ok(!("error" in signed));
  if ("error" in signed) return;
  const earlier = decodeURIComponent(cookieOf(seatIn(signed.cookies) as string).slice("mavren-seat=".length));
  assert.ok(await d.liveSeat(earlier), "the earlier sign-in is live before recovery");
  // Recover with the registered home phone (user verified), a spare code and a new code.
  const ro = await d.recoverOptions(asRequest());
  assert.ok(!("error" in ro), `recoverOptions ${JSON.stringify(ro)}`);
  if ("error" in ro) return;
  const challenge = (ro.options as { challenge: string }).challenge;
  const refused = await d.recoverSeat(asRequest(cookieOf(ro.cookie)), phone.assert(challenge, ORIGIN, RP, false) as never, spare[0], "marsh-lantern-73");
  assert.ok("error" in refused, "recovery without user verification is refused");
  assert.ok(await d.liveSeat(earlier), "a refused recovery ends nothing");
  const ro2 = await d.recoverOptions(asRequest());
  if ("error" in ro2) throw new Error("no recover options");
  const challenge2 = (ro2.options as { challenge: string }).challenge;
  const done = await d.recoverSeat(asRequest(cookieOf(ro2.cookie)), phone.assert(challenge2, ORIGIN, RP, true) as never, spare[0], "marsh-lantern-73");
  assert.ok(!("error" in done), `recoverSeat ${JSON.stringify(done)}`);
  assert.equal(await d.liveSeat(earlier), null, "the sign-in made before recovery is ended");
});
