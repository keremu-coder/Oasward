import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { checkAgainstChain, checkSignature, signCheckpoint } from "./checkpoint";

const keys = generateKeyPairSync("ed25519");
const priv = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const pub = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const other = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
const H = "a".repeat(64);
const base = { company: "11111111-1111-4111-8111-111111111111", seq: 42, hash: H, at: "2026-12-08T10:00:00Z", keyId: "k1" };

test("a signed checkpoint verifies, and only with the right public key", () => {
  const c = signCheckpoint(base, priv);
  assert.equal(checkSignature(c, pub), true);
  assert.equal(checkSignature(c, other), false);
});

test("changing any field breaks the signature", () => {
  const c = signCheckpoint(base, priv);
  for (const change of [{ seq: 43 }, { hash: "b".repeat(64) }, { at: "2026-12-09T10:00:00Z" }, { keyId: "k2" }, { company: "22222222-2222-4222-8222-222222222222" }]) {
    assert.equal(checkSignature({ ...c, ...change }, pub), false, JSON.stringify(change));
  }
});

test("malformed input is refused, never signed", () => {
  assert.throws(() => signCheckpoint({ ...base, hash: "short" }, priv));
  assert.throws(() => signCheckpoint({ ...base, seq: 0 }, priv));
  assert.equal(checkSignature({ ...signCheckpoint(base, priv), signature: "not base64 at all!!" }, pub), false);
});

test("a rewritten chain is caught, a shorter chain is caught, an honest chain passes", () => {
  const c = signCheckpoint(base, priv);
  assert.deepEqual(checkAgainstChain(c, pub, [{ seq: 41, hash: "c".repeat(64) }, { seq: 42, hash: H }, { seq: 43, hash: "d".repeat(64) }]), { ok: true });
  assert.deepEqual(checkAgainstChain(c, pub, [{ seq: 42, hash: "e".repeat(64) }]), { ok: false, why: "history_changed" });
  assert.deepEqual(checkAgainstChain(c, pub, [{ seq: 10, hash: H }]), { ok: false, why: "chain_shorter_than_checkpoint" });
  assert.deepEqual(checkAgainstChain(c, other, [{ seq: 42, hash: H }]), { ok: false, why: "bad_signature" });
});
