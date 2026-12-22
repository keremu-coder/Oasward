// Test kit for the first-device spare code handling: a claimed owner at the "register first device" step, over a store that can be told to fail.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ConflictError, FileStore, useStore, type Store } from "./store";
import { SoftKey } from "./softkey.testkit";
import { totp } from "./totp";

export const ORIGIN = "https://door.example";
const RP = "door.example";

export type Fault = "none" | "conflict-always" | "conflict-twice" | "down";

/** Wraps the file store. After the first device is saved (a write to keys.json), writes to factors.json fail as told. */
export class FaultStore implements Store {
  private inner = new FileStore();
  fault: Fault = "none";
  armed = false;
  factorWrites = 0;
  factorFailures = 0;
  get(name: string) { return this.inner.get(name); }
  async put(name: string, body: string) {
    if (name.endsWith("factors.json")) {
      this.factorWrites++;
      if (this.armed && this.fault !== "none") {
        if (this.fault === "conflict-always" || (this.fault === "conflict-twice" && this.factorFailures < 2)) { this.factorFailures++; throw new ConflictError(); }
        if (this.fault === "down") { this.factorFailures++; throw new Error("database unavailable"); }
      }
    }
    await this.inner.put(name, body);
    if (name.endsWith("keys.json")) this.armed = true;
  }
}

export function freshOwner(label: string, setupToken?: string) {
  process.chdir(mkdtempSync(path.join(tmpdir(), `oasward-spare-${label}-`)));
  process.env.MAVREN_SESSION_SECRET = "s".repeat(40);
  process.env.MAVREN_ORIGIN = ORIGIN;
  delete process.env.MAVREN_STORE;
  delete process.env.MAVREN_DEVICE_CHECK;
  if (setupToken) process.env.MAVREN_SETUP_TOKEN = setupToken; else delete process.env.MAVREN_SETUP_TOKEN;
  const faults = new FaultStore();
  useStore(faults);
  const realNow = Date.now.bind(Date);
  const logs: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
  return {
    faults,
    logs,
    restore: () => { Date.now = realNow; console.warn = warn; },
    async toFaceSetup() {
      const d = await import("./door.server");
      const claimed = await d.claimOwner("yard-gate-19", setupToken ?? "");
      assert.ok(!("error" in claimed) && claimed.secret && claimed.backups);
      if ("error" in claimed || !claimed.secret || !claimed.backups) throw new Error("claim");
      Date.now = () => realNow() + 120_000;
      const done = await d.finishSignIn(decodeURIComponent(claimed.cookie.split(";")[0].slice("mavren-wait=".length)), totp(claimed.secret));
      if ("error" in done || !("step" in done)) throw new Error("finish");
      const pass = done.cookies[0].split(";")[0];
      return {
        spare: claimed.backups,
        async register(proof: string, key = new SoftKey()) {
          const options = await d.faceOptions(new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: pass } }));
          if ("error" in options) throw new Error(options.error);
          const challenge = (options.options as { challenge: string }).challenge;
          const answer = key.register(challenge, ORIGIN, RP, true);
          return d.faceCheck(new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: options.cookie.split(";")[0] } }), answer as never, true, false, proof);
        },
        async auditTexts(): Promise<string[]> {
          const d2 = await import("./door.server");
          return (await d2.readLedger()).audit.map((item) => item.text);
        },
      };
    },
  };
}
