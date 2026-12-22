import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-face-")));
process.env.MAVREN_SESSION_SECRET = "f".repeat(40);
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_SETUP_TOKEN;

let ownerSecret = "";

function cookieOf(setCookie: string): string {
  return setCookie.split(";")[0];
}

test("Even when the installer allowed older phones, Skip does not open the owner seat (OAS-2026-002)", async () => {
  process.env.MAVREN_DEVICE_CHECK = "relaxed";
  const { claimOwner, faceCheck, finishSignIn } = await import("./door.server");
  const claimed = await claimOwner("yard-gate-19", "");
  assert.ok(!("error" in claimed) && claimed.secret);
  if ("error" in claimed || !claimed.secret) return;
  ownerSecret = claimed.secret;
  const token = decodeURIComponent(cookieOf(claimed.cookie).slice("mavren-wait=".length));
  const finished = await finishSignIn(token, totp(claimed.secret));
  assert.ok(!("error" in finished) && "step" in finished && finished.step === "face-setup");
  if ("error" in finished || !("step" in finished)) return;

  const request = new Request("http://127.0.0.1/api/enter/face", { headers: { cookie: cookieOf(finished.cookies[0]) } });
  const skipped = await faceCheck(request, {} as never, false, true);
  assert.ok("error" in skipped, "skip must be refused even in relaxed mode");
  assert.ok(!("cookies" in skipped), "and no seat is issued");

  // A real face answer still needs a challenge, so it cannot ride on the same pass.
  const real = await faceCheck(request, {} as never, false, false);
  assert.ok("error" in real && /Start the face check again/.test(real.error));
  delete process.env.MAVREN_DEVICE_CHECK;
});

test("By default the owner cannot skip the face, so a stolen code and six numbers are not enough", async () => {
  delete process.env.MAVREN_DEVICE_CHECK;
  const { faceCheck, faceOptions, finishSignIn, beginSignIn } = await import("./door.server");
  const begun = await beginSignIn("owner", "yard-gate-19", "house");
  assert.ok(!("error" in begun) && begun.step === "factor", "the owner already has six numbers set up");
  if ("error" in begun || begun.step !== "factor") return;
  const token = decodeURIComponent(cookieOf(begun.cookie).slice("mavren-wait=".length));
  const finished = await finishSignIn(token, totp(ownerSecret, Date.now() + 30_000));
  assert.ok(!("error" in finished) && "step" in finished, "the six numbers lead to the face step");
  if ("error" in finished || !("step" in finished)) return;
  assert.equal(finished.canSkip, false, "the screen must not offer Skip");
  const request = new Request("http://127.0.0.1/api/enter/face", { headers: { cookie: cookieOf(finished.cookies[0]) } });
  const options = await faceOptions(request);
  assert.ok(!("error" in options) && options.canSkip === false);
  const skipped = await faceCheck(request, {} as never, false, true);
  assert.ok("error" in skipped, "skip must be refused");
});
