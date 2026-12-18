import assert from "node:assert/strict";
import { test } from "node:test";
import { claimTotpStep, factorRef, forgetLocalClaims } from "./totpclaim.server";
import { totpStep, totp, randomSecret } from "./totp";
import { useCorePool } from "./core.server";

delete process.env.OASWARD_CORE_URL;

test("without the core database, a time-step is claimed once in this process (the weaker mode)", async () => {
  forgetLocalClaims();
  const ref = factorRef(randomSecret());
  assert.equal(await claimTotpStep(ref, 1000), "claimed");
  assert.equal(await claimTotpStep(ref, 1000), "replayed");
  assert.equal(await claimTotpStep(ref, 1001), "claimed", "the next step is a different claim");
  assert.equal(await claimTotpStep(factorRef(randomSecret()), 1000), "claimed", "another phone key is independent");
});

test("a phone key's fingerprint is stable, different per key, and is not the secret", () => {
  const a = randomSecret(); const b = randomSecret();
  assert.equal(factorRef(a), factorRef(a));
  assert.notEqual(factorRef(a), factorRef(b));
  assert.ok(!factorRef(a).includes(a));
  assert.match(factorRef(a), /^[a-f0-9]{64}$/);
});

test("totpStep names the step a code belongs to, and refuses codes from outside the window", () => {
  const secret = randomSecret();
  const at = Date.now();
  assert.equal(totpStep(secret, totp(secret, at), at), Math.floor(at / 30_000));
  assert.equal(totpStep(secret, totp(secret, at - 10 * 60_000), at), null);
  assert.equal(totpStep(secret, "12345", at), null);
});

test("with the core database in use: the database decides; an unreachable database means unavailable, never accepted", async () => {
  process.env.OASWARD_CORE_URL = "postgres://test";
  const seen = new Set<string>();
  let mode: "ok" | "down" | "missing" = "ok";
  const db = { async query(text: string, values: unknown[] = []) {
    if (!text.includes("claim_totp_step")) return { rows: [] };
    if (mode === "down") throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
    if (mode === "missing") throw Object.assign(new Error("missing"), { code: "42883" });
    const key = values.join(":");
    if (seen.has(key)) return { rows: [{ won: false }] };
    seen.add(key);
    return { rows: [{ won: true }] };
  } };
  useCorePool({ ...db, async connect() { return { ...db, release() {} }; } } as never, "auth");
  forgetLocalClaims();
  const ref = factorRef(randomSecret());
  assert.equal(await claimTotpStep(ref, 5), "claimed");
  forgetLocalClaims(); // another instance
  assert.equal(await claimTotpStep(ref, 5), "replayed");
  mode = "down";
  assert.equal(await claimTotpStep(ref, 6), "unavailable");
  mode = "missing";
  assert.equal(await claimTotpStep(ref, 7), "claimed", "before migration 073, the in-process claim applies");
  assert.equal(await claimTotpStep(ref, 7), "replayed");
  useCorePool(null, "auth");
  delete process.env.OASWARD_CORE_URL;
});
