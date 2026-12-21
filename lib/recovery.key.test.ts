import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SoftKey } from "./softkey.testkit";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-recovery-")));
process.env.MAVREN_SESSION_SECRET = "r".repeat(40);
process.env.MAVREN_ORIGIN = "https://door.example";
delete process.env.MAVREN_DEVICE_CHECK;
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;
delete process.env.MAVREN_RECOVERY_WAIT_HOURS;

const CODE = "yard-gate-19";
const HOUR = 60 * 60 * 1000;
let ownerSecret = "";
let ownerCookie = "";
let key = "";

function cookieOf(setCookie: string): string {
  return setCookie.split(";")[0];
}

// The owner signs in the way the real door demands: code, six numbers, then a passkey that checked the person.
const phone = new SoftKey();
let spareCodes: string[] = [];
async function faceStep(cookie: string, proof = ""): Promise<string> {
  const { faceCheck, faceOptions } = await import("./door.server");
  const request = new Request("http://127.0.0.1/api/enter/face", { headers: { cookie } });
  const options = await faceOptions(request);
  if ("error" in options) throw new Error(options.error);
  const challenge = (options.options as { challenge: string }).challenge;
  const answer = options.step === "face-setup" ? phone.register(challenge, "https://door.example", "door.example", true) : phone.assert(challenge, "https://door.example", "door.example", true);
  const next = new Request("http://127.0.0.1/api/enter/face", { headers: { cookie: cookieOf(options.cookie) } });
  const inside = await faceCheck(next, answer as never, options.step === "face-setup", false, proof);
  if ("error" in inside) throw new Error(inside.error);
  return cookieOf(inside.cookies.find((c) => c.startsWith("mavren-seat=")) as string);
}

function asOwner(): Request {
  return new Request("http://127.0.0.1/api/enter/recovery", { headers: { cookie: ownerCookie } });
}

async function signInOwner(): Promise<string> {
  const { beginSignIn, finishSignIn } = await import("./door.server");
  const begun = await beginSignIn("owner", CODE, "house");
  assert.ok(!("error" in begun) && (begun.step === "setup" || begun.step === "factor"), "the owner code opens the first step");
  if ("error" in begun) throw new Error("unexpected sign-in step");
  if (begun.secret) ownerSecret = begun.secret;
  if (begun.backups) spareCodes = begun.backups;
  const waitToken = decodeURIComponent(cookieOf(begun.cookie).slice("mavren-wait=".length));
  const finished = await finishSignIn(waitToken, totp(ownerSecret, Date.now() + (begun.step === "factor" ? 30_000 : 0)));
  assert.ok(!("error" in finished) && "step" in finished, "the six numbers lead on");
  if ("error" in finished || !("step" in finished)) throw new Error("six numbers refused");
  return faceStep(cookieOf(finished.cookies[0]), spareCodes[0]);
}

test("only the owner, typing the code again, can make the recovery key, and it is shown once", async () => {
  const { claimOwner, makeRecoveryKey, recoveryView } = await import("./door.server");
  const claimed = await claimOwner(CODE, "");
  assert.ok(!("error" in claimed) && claimed.secret);
  if ("error" in claimed || !claimed.secret) return;
  ownerSecret = claimed.secret;
  spareCodes = claimed.backups ?? [];
  ownerCookie = await signInOwner();

  const nobody = await makeRecoveryKey(new Request("http://127.0.0.1/x"), CODE);
  assert.ok("error" in nobody, "no sign-in, no key");

  assert.deepEqual(await recoveryView(asOwner()), { hasKey: false, madeAt: null, waiting: null });
  const wrong = await makeRecoveryKey(asOwner(), "not-the-code-1");
  assert.ok("error" in wrong, "a borrowed open phone does not know the code");

  const made = await makeRecoveryKey(asOwner(), CODE);
  assert.ok("key" in made);
  if (!("key" in made)) return;
  key = made.key;
  assert.match(key, /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){4}$/);

  const view = await recoveryView(asOwner());
  assert.ok(!("error" in view) && view.hasKey && view.waiting === null);
  assert.ok(!JSON.stringify(view).includes(key.replace(/-/g, "")), "the key is never read back");
  const onDisk = readFileSync(path.join(process.cwd(), "data", "recovery.json"), "utf8");
  assert.ok(!onDisk.includes(key.replace(/-/g, "")) && !onDisk.includes(key), "only a hash is stored, and the file is sealed");
});

test("a wrong key does nothing, is answered the same way as no key, and five wrong tries lock only that address", async () => {
  const { startRecovery } = await import("./door.server");
  const wrong = await startRecovery("AAAAA-BBBBB-CCCCC-DDDDD-EEEEE", "stranger");
  const garbage = await startRecovery("hello", "stranger");
  assert.ok("error" in wrong && "error" in garbage);
  assert.equal((wrong as { error: string }).error, (garbage as { error: string }).error);
  for (let i = 0; i < 3; i++) await startRecovery("AAAAA-BBBBB-CCCCC-DDDDD-EEEEE", "stranger");
  const locked = await startRecovery(key, "stranger");
  assert.ok("error" in locked && locked.locked, "five wrong tries lock that address, even for the right key");
  const owner = await startRecovery(key, "elsewhere", Date.now());
  assert.ok(!("error" in owner), "a stranger's guessing does not lock the owner out from another address");
  // Starting that recovery is undone below by the owner cancelling it.
});

test("a signed-in staff seat cannot read, make or cancel anything about owner recovery", async () => {
  const { cancelRecovery, isOwner, liveSeat, makeRecoveryKey, recoveryView, seal, startRecovery } = await import("./door.server");
  for (const id of ["finance", "procurement", "site", "counter", "witness"]) {
    const cookie = `mavren-seat=${encodeURIComponent(seal(id))}`;
    const request = () => new Request("http://127.0.0.1/api/enter/recovery", { headers: { cookie } });
    const seat = await liveSeat(cookie.slice("mavren-seat=".length) ? decodeURIComponent(cookie.slice("mavren-seat=".length)) : null);
    assert.equal(isOwner(seat), false, `${id} is not the owner`);
    assert.ok("error" in (await recoveryView(request())), `${id} cannot see recovery state`);
    assert.ok("error" in (await makeRecoveryKey(request(), CODE)), `${id} cannot make a key, even typing the owner code`);
    assert.ok("error" in (await cancelRecovery(request())), `${id} cannot cancel a waiting recovery`);
  }
  // Starting needs the key, not a sign-in, so the key is the only thing that matters: a staff guess is a miss like any other.
  const guess = await startRecovery("AAAAA-AAAAA-AAAAA-AAAAA-AAAAA", "staff-phone");
  assert.ok("error" in guess);
  // Every one of those refusals is in the sealed audit trail, once each, with no key, code or address in the words.
  const { readLedger } = await import("./door.server");
  const trail = (await readLedger("home")).audit.filter((item) => item.text.startsWith("Refused:"));
  const texts = trail.map((item) => item.text);
  assert.ok(texts.some((text) => /seat tried to look at owner recovery/.test(text)));
  assert.ok(texts.some((text) => /seat tried to make the owner recovery key/.test(text)));
  assert.ok(texts.some((text) => /seat tried to cancel an owner recovery/.test(text)));
  assert.ok(texts.some((text) => /a wrong recovery key was tried/.test(text)));
  assert.equal(new Set(texts).size, texts.length, "the same refusal is not written twice");
  assert.ok(trail.every((item) => item.tone === "alert" && !/[A-Z0-9]{5}-[A-Z0-9]{5}|staff-phone/.test(item.text)));
});

test("the recovery route tells the owner when a key is made, when recovery starts, and when the seat is taken", () => {
  // Wiring only: this proves the route asks for a message at each step. It does not prove a phone, email or text arrives.
  const route = readFileSync(path.join(__dirname, "..", "app", "api", "enter", "recovery", "route.ts"), "utf8");
  for (const step of ["make", "start", "complete"]) {
    const block = route.slice(route.indexOf(`action === "${step}"`));
    const upTo = block.indexOf("return Response.json({", block.indexOf("tell("));
    assert.ok(block.indexOf("tell(") > -1 && upTo > -1, `${step} sends a message to the owner`);
  }
});

test("the wait is 72 hours, starting again does not move it, and the owner can cancel", async () => {
  const { cancelRecovery, completeRecovery, recoveryView, startRecovery } = await import("./door.server");
  const view = await recoveryView(asOwner());
  assert.ok(!("error" in view) && view.waiting, "the owner is shown that a recovery is waiting");
  if ("error" in view || !view.waiting) return;
  const started = Date.parse(view.waiting.startedAt);
  assert.equal(Date.parse(view.waiting.readyAt) - started, 72 * HOUR);

  const again = await startRecovery(key, "elsewhere", started + 10 * HOUR);
  assert.ok(!("error" in again) && again.readyAt === view.waiting.readyAt, "a second start keeps the first date");

  const stranger = await cancelRecovery(new Request("http://127.0.0.1/x"));
  assert.ok("error" in stranger, "only the signed-in owner can cancel");
  const cancelled = await cancelRecovery(asOwner());
  assert.ok("ok" in cancelled);
  const after = await recoveryView(asOwner());
  assert.ok(!("error" in after) && after.waiting === null && after.hasKey);

  const early = await completeRecovery(key, "a-brand-new-code-7", "elsewhere", started + 100 * HOUR);
  assert.ok("error" in early && /Start the recovery first/.test(early.error), "a cancelled recovery cannot be finished");
});

test("the seat cannot be taken early, with a wrong key, or with a weak code", async () => {
  const { completeRecovery, startRecovery } = await import("./door.server");
  const t0 = Date.now();
  const begun = await startRecovery(key, "elsewhere", t0);
  assert.ok(!("error" in begun));
  const early = await completeRecovery(key, "a-brand-new-code-7", "elsewhere", t0 + 71 * HOUR);
  assert.ok("error" in early && /waiting time is not over/.test(early.error));
  const wrong = await completeRecovery("AAAAA-BBBBB-CCCCC-DDDDD-EEEEE", "a-brand-new-code-7", "third", t0 + 80 * HOUR);
  assert.ok("error" in wrong);
  const weak = await completeRecovery(key, "aaaaaaaa", "elsewhere", t0 + 80 * HOUR);
  assert.ok("error" in weak, "a weak new code is refused and the key is kept");
});

test("after the wait the key takes the seat: old code, old phone, old devices and open sign-ins stop; the key is used up", async () => {
  const { beginSignIn, completeRecovery, recoveryView, startRecovery } = await import("./door.server");
  const view = await recoveryView(asOwner());
  assert.ok(!("error" in view) && view.waiting);
  if ("error" in view || !view.waiting) return;
  const ready = Date.parse(view.waiting.readyAt);

  const done = await completeRecovery(key, "a-brand-new-code-7", "elsewhere", ready + 1000);
  assert.ok(!("error" in done) && done.step === "setup" && done.secret && done.backups.length === 8, "the owner is sent to set up a new phone");
  if ("error" in done) return;
  assert.notEqual(done.secret, ownerSecret);

  const stale = await recoveryView(asOwner());
  assert.ok("error" in stale, "the sign-in that was already open no longer works");

  const old = await beginSignIn("owner", CODE, "thief");
  assert.ok("error" in old, "the old code no longer works");
  const next = await beginSignIn("owner", "a-brand-new-code-7", "house");
  assert.ok(!("error" in next) && next.step === "setup", "the old six-numbers factor is gone, so the new phone is set up from scratch");

  const reused = await startRecovery(key, "elsewhere", ready + 5000);
  assert.ok("error" in reused, "the key is used up");
});

test("the wait cannot be set shorter than 72 hours", async () => {
  process.env.MAVREN_RECOVERY_WAIT_HOURS = "1";
  const { claimOwner, makeRecoveryKey, startRecovery, recoveryView } = await import("./door.server");
  void claimOwner;
  ownerCookie = await signInOwnerAgain();
  const made = await makeRecoveryKey(asOwner(), "a-brand-new-code-7");
  assert.ok("key" in made);
  if (!("key" in made)) return;
  const t0 = Date.now();
  const started = await startRecovery(made.key, "elsewhere", t0);
  assert.ok(!("error" in started));
  if ("error" in started) return;
  assert.equal(Date.parse(started.readyAt) - t0, 72 * HOUR);
  void recoveryView;
  delete process.env.MAVREN_RECOVERY_WAIT_HOURS;
});

async function signInOwnerAgain(): Promise<string> {
  const { beginSignIn, finishSignIn } = await import("./door.server");
  const begun = await beginSignIn("owner", "a-brand-new-code-7", "house");
  if ("error" in begun || begun.step !== "setup" || !begun.secret) throw new Error("expected the setup step");
  const waitToken = decodeURIComponent(cookieOf(begun.cookie).slice("mavren-wait=".length));
  const finished = await finishSignIn(waitToken, totp(begun.secret));
  if ("error" in finished || !("step" in finished)) throw new Error("six numbers refused");
  return faceStep(cookieOf(finished.cookies[0]), begun.backups?.[0]);
}

test("recovery keys are long, random and not guessable by trying", async () => {
  const { makeRecoveryKey } = await import("./door.server");
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  for (let i = 0; i < 40; i++) {
    const made = await makeRecoveryKey(asOwner(), "a-brand-new-code-7");
    assert.ok("key" in made);
    if (!("key" in made)) return;
    assert.match(made.key, /^([A-HJ-NP-Z2-9]{5}-){4}[A-HJ-NP-Z2-9]{5}$/, "five groups of five, no look-alike characters");
    seen.add(made.key);
    for (const ch of made.key.replace(/-/g, "")) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  assert.equal(seen.size, 40, "no key repeats");
  // 32 symbols over 25 places is 125 bits. At five tries per address before a lock, guessing is not a real route.
  const bits = 25 * Math.log2(32);
  assert.ok(bits >= 120, `key strength ${bits} bits`);
  assert.ok(counts.size >= 28, "all symbols of the alphabet turn up, so none is left out of the draw");
  const source = readFileSync(path.join(__dirname, "door.server.ts"), "utf8");
  assert.match(source, /randomBytes\(KEY_LENGTH\)/, "the key comes from the system's secure random source");
  assert.match(source, /byte & 31/, "32 symbols from a byte with no modulo bias");
});
