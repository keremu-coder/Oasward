// A failed face or fingerprint check must not use up the spare code that was offered with it.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SoftKey } from "./softkey.testkit";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-firstkey-uv-")));
process.env.MAVREN_SESSION_SECRET = "u".repeat(40);
process.env.MAVREN_ORIGIN = "https://door.example";
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;
delete process.env.MAVREN_DEVICE_CHECK;
const ORIGIN = "https://door.example";
const RP = "door.example";
const asRequest = (c: string) => new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: c } });
const cookieOf = (c: string) => c.split(";")[0];

test("a device that fails the face check, or sends a broken answer, leaves the spare code unused; the same code then registers the device", async () => {
  const d = await import("./door.server");
  const claimed = await d.claimOwner("yard-gate-19", "");
  assert.ok(!("error" in claimed) && claimed.secret && claimed.backups);
  if ("error" in claimed || !claimed.secret || !claimed.backups) return;
  const realNow = Date.now.bind(Date);
  Date.now = () => realNow() + 120_000;
  const done = await d.finishSignIn(decodeURIComponent(cookieOf(claimed.cookie).slice("mavren-wait=".length)), totp(claimed.secret));
  if ("error" in done || !("step" in done)) throw new Error("finish");
  const pass = cookieOf(done.cookies[0]);
  const spare = claimed.backups[3];
  const attempt = async (key: SoftKey, verified: boolean, mangle = false) => {
    const options = await d.faceOptions(asRequest(pass));
    if ("error" in options) throw new Error(options.error);
    const challenge = (options.options as { challenge: string }).challenge;
    const answer = key.register(challenge, ORIGIN, RP, verified) as unknown as Record<string, unknown>;
    if (mangle) answer.response = { ...(answer.response as object), attestationObject: "AAAA" };
    return d.faceCheck(asRequest(cookieOf(options.cookie)), answer as never, true, false, spare);
  };
  assert.ok("error" in (await attempt(new SoftKey(), false)), "no face or fingerprint check: refused");
  assert.ok("error" in (await attempt(new SoftKey(), true, true)), "a broken answer: refused");
  // The spare code is still unused: recovery cannot be tried yet (no device), so prove it by registering with the very same code.
  const good = await attempt(new SoftKey(), true);
  assert.ok(!("error" in good), `the same spare code registers the device after the failures: ${JSON.stringify(good)}`);
  // And now it is used up: a late attempt with it is refused because a device exists, and the code no longer opens recovery either (see owner.firstkey.test.ts).
  Date.now = realNow;
});
