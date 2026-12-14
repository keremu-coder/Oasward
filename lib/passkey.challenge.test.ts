import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// A face or fingerprint challenge may be answered once. These tests cover our own one-time use and counter checks.
// They do not run the WebAuthn library's cryptography: a real device and the real library are needed for that.
process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-challenge-")));
const SECRET = "p".repeat(40);
process.env.MAVREN_SESSION_SECRET = SECRET;
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;
mkdirSync("data", { recursive: true });

function waitCookie(payload: Record<string, unknown>, ms = 60_000): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ms })).toString("base64url");
  const token = `${body}.${createHmac("sha256", SECRET).update(`wait.${body}`).digest("base64url")}`;
  return `mavren-wait=${encodeURIComponent(token)}`;
}
const asRequest = (cookie: string) => new Request("http://127.0.0.1/api/enter/face", { headers: { cookie } });
const ANSWER = { id: "synthetic-credential", rawId: "x", response: {}, type: "public-key", clientExtensionResults: {} } as never;
const START = /Start the face check again/;

test("a challenge is accepted once, and a second use of it is refused", async () => {
  const { consumeChallenge } = await import("./door.server");
  assert.equal(await consumeChallenge("challenge-one-synthetic"), true);
  assert.equal(await consumeChallenge("challenge-one-synthetic"), false);
  assert.equal(await consumeChallenge("challenge-two-synthetic"), true, "another challenge is unaffected");
});

test("ten answers sent at once with one challenge: exactly one is accepted", async () => {
  const { consumeChallenge } = await import("./door.server");
  const results = await Promise.all(Array.from({ length: 10 }, () => consumeChallenge("challenge-race-synthetic")));
  assert.equal(results.filter(Boolean).length, 1);
});

test("a used challenge is remembered longer than its cookie lives, then forgotten so the record stays small", async () => {
  const { consumeChallenge } = await import("./door.server");
  const t0 = Date.now();
  assert.equal(await consumeChallenge("challenge-time-synthetic", t0), true);
  assert.equal(await consumeChallenge("challenge-time-synthetic", t0 + 19 * 60_000), false, "still remembered after the 10-minute cookie is dead");
  assert.equal(await consumeChallenge("challenge-time-synthetic", t0 + 21 * 60_000), true, "forgotten after 20 minutes");
});

test("a record that cannot be read stops the check instead of skipping it", async () => {
  const { consumeChallenge } = await import("./door.server");
  writeFileSync("data/challenges.json", "this is not a sealed record");
  await assert.rejects(() => consumeChallenge("challenge-broken-synthetic"));
  const { rmSync } = await import("node:fs");
  rmSync("data/challenges.json", { force: true });
});

test("a passkey counter must move forward; zero stays zero for keys that never count; a rollback is refused", async () => {
  const { counterMoved } = await import("./door.server");
  assert.equal(counterMoved(5, 6), true);
  assert.equal(counterMoved(0, 1), true);
  assert.equal(counterMoved(0, 0), true, "a passkey that always reports zero");
  assert.equal(counterMoved(5, 5), false, "the same number again");
  assert.equal(counterMoved(5, 4), false, "went back");
  assert.equal(counterMoved(7, 0), false, "reset to zero after counting");
  assert.equal(counterMoved(Number.NaN, 1), false);
  assert.equal(counterMoved(1, Number.POSITIVE_INFINITY), false);
});

test("the face route: the first answer is looked at, a replay of the same cookie is refused, and so are wrong purpose, wrong person and expired", async () => {
  const { faceCheck } = await import("./door.server");
  const cookie = waitCookie({ id: "owner", kind: "face", challenge: "face-replay-synthetic" });
  const first = await faceCheck(asRequest(cookie), ANSWER, false, false);
  assert.ok("error" in first && !START.test(first.error), `first use is examined, not refused as stale: ${JSON.stringify(first)}`);
  const replay = await faceCheck(asRequest(cookie), ANSWER, false, false);
  assert.ok("error" in replay && START.test(replay.error), "the same cookie and answer again is refused");

  const wrongPurpose = await faceCheck(asRequest(waitCookie({ id: "owner", kind: "recover", challenge: "face-purpose-synthetic" })), ANSWER, false, false);
  assert.ok("error" in wrongPurpose && START.test(wrongPurpose.error));
  const wrongPerson = await faceCheck(asRequest(waitCookie({ id: "ibrahim", kind: "face", challenge: "face-person-synthetic" })), ANSWER, false, false);
  assert.ok("error" in wrongPerson && START.test(wrongPerson.error));
  const expired = await faceCheck(asRequest(waitCookie({ id: "owner", kind: "face", challenge: "face-expired-synthetic" }, -1000)), ANSWER, false, false);
  assert.ok("error" in expired && START.test(expired.error));
  const none = await faceCheck(new Request("http://127.0.0.1/api/enter/face"), ANSWER, false, false);
  assert.ok("error" in none && START.test(none.error));
});

test("two answers with one cookie sent at the same moment: only one is examined", async () => {
  const { faceCheck } = await import("./door.server");
  const cookie = waitCookie({ id: "owner", kind: "face", challenge: "face-concurrent-synthetic" });
  const results = await Promise.all(Array.from({ length: 6 }, () => faceCheck(asRequest(cookie), ANSWER, false, false)));
  const examined = results.filter((r) => "error" in r && !START.test(r.error));
  const refused = results.filter((r) => "error" in r && START.test(r.error));
  assert.equal(examined.length, 1);
  assert.equal(refused.length, 5);
});

test("recovery by passkey: a face cookie cannot be used there, and a recover cookie works once", async () => {
  const { recoverSeat } = await import("./door.server");
  const wrong = await recoverSeat(asRequest(waitCookie({ id: "owner", kind: "face", challenge: "recover-purpose-synthetic" })), ANSWER as never, "AAAA-BBBB", "a new synthetic code for tests 17");
  assert.ok("error" in wrong && /Start again from a device/.test(wrong.error));
  const cookie = waitCookie({ id: "owner", kind: "recover", challenge: "recover-replay-synthetic" });
  const first = await recoverSeat(asRequest(cookie), ANSWER as never, "AAAA-BBBB", "a new synthetic code for tests 17");
  assert.ok("error" in first && !/Start again from a device/.test(first.error), `first use is examined: ${JSON.stringify(first)}`);
  const replay = await recoverSeat(asRequest(cookie), ANSWER as never, "AAAA-BBBB", "a new synthetic code for tests 17");
  assert.ok("error" in replay && /Start again from a device/.test(replay.error));
});
