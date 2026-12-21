// The server's setup key (MAVREN_SETUP_TOKEN, already part of the deployment) is the other accepted proof for the first device.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SoftKey } from "./softkey.testkit";
import { totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-firstkey-token-")));
process.env.MAVREN_SESSION_SECRET = "g".repeat(40);
process.env.MAVREN_ORIGIN = "https://door.example";
const TOKEN = "setup-key-" + "k".repeat(30);
process.env.MAVREN_SETUP_TOKEN = TOKEN;
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_DEVICE_CHECK;
const ORIGIN = "https://door.example";
const RP = "door.example";
const CODE = "yard-gate-19";
const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;
const tick = (s = 120) => { skew += s * 1000; };
const cookieOf = (c: string) => c.split(";")[0];
const asRequest = (...c: string[]) => new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: c.join("; ") } });
type Door = typeof import("./door.server");
const door = (): Promise<Door> => import("./door.server");

test("the setup key is accepted once the owner code and six numbers are right; a wrong key and the code alone are refused", async () => {
  const d = await door();
  const claimed = await d.claimOwner(CODE, TOKEN);
  assert.ok(!("error" in claimed) && claimed.secret);
  if ("error" in claimed || !claimed.secret) return;
  tick();
  const token = decodeURIComponent(cookieOf(claimed.cookie).slice("mavren-wait=".length));
  const finished = await d.finishSignIn(token, totp(claimed.secret));
  assert.ok(!("error" in finished) && "step" in finished && finished.step === "face-setup");
  if ("error" in finished || !("step" in finished)) return;
  const wait = cookieOf(finished.cookies[0]);
  const device = new SoftKey();
  const go = async (proof: string) => {
    const options = await d.faceOptions(asRequest(wait));
    if ("error" in options) throw new Error(options.error);
    const challenge = (options.options as { challenge: string }).challenge;
    return d.faceCheck(asRequest(cookieOf(options.cookie)), device.register(challenge, ORIGIN, RP, true) as never, true, false, proof);
  };
  assert.ok("error" in (await go("")), "no proof");
  assert.ok("error" in (await go("wrong-" + TOKEN)), "wrong setup key");
  assert.ok("error" in (await go(CODE)), "the owner code is not a proof");
  const ok = await go(TOKEN);
  assert.ok(!("error" in ok), `the setup key registers the first device: ${JSON.stringify(ok)}`);
});
