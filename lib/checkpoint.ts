// Signed audit checkpoints (audit finding R-10).
// The database chain proves that history was not edited by an ordinary user. It cannot prove that an administrator did not rebuild the whole chain.
// A checkpoint is a small statement "company X, record N, fingerprint H, at time T", signed with a key that is NOT in the database. Anyone holding the
// public key and a copy of the statement can later check the live chain against it. A rewritten history no longer matches a copy kept elsewhere.
// This file only signs and checks. The private key lives outside the database (never in this repository), and where copies are kept is a founder decision.
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export type Checkpoint = { company: string; seq: number; hash: string; at: string; keyId: string; signature: string };
export type ChainPoint = { seq: number; hash: string };

const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The exact bytes that are signed. Fixed field order, so no two different statements share a message. */
export function message(c: Pick<Checkpoint, "company" | "seq" | "hash" | "at" | "keyId">): Buffer {
  return Buffer.from(`oasward-checkpoint-v1|${c.company.toLowerCase()}|${c.seq}|${c.hash.toLowerCase()}|${c.at}|${c.keyId}`, "utf8");
}

function wellFormed(c: Omit<Checkpoint, "signature">): boolean {
  return UUID.test(c.company) && Number.isSafeInteger(c.seq) && c.seq >= 1 && HEX64.test(c.hash.toLowerCase())
    && !Number.isNaN(Date.parse(c.at)) && /^[A-Za-z0-9._-]{1,40}$/.test(c.keyId);
}

export function signCheckpoint(input: Omit<Checkpoint, "signature">, privateKeyPem: string): Checkpoint {
  if (!wellFormed(input)) throw new Error("checkpoint_invalid");
  const signature = sign(null, message(input), createPrivateKey(privateKeyPem)).toString("base64");
  return { ...input, signature };
}

export function checkSignature(c: Checkpoint, publicKeyPem: string): boolean {
  try {
    if (!wellFormed(c)) return false;
    return verify(null, message(c), createPublicKey(publicKeyPem), Buffer.from(c.signature, "base64"));
  } catch {
    return false;
  }
}

export type Verdict = { ok: true } | { ok: false; why: "bad_signature" | "history_changed" | "chain_shorter_than_checkpoint" };

/** A checkpoint is satisfied only if its signature is genuine AND the live chain still holds the same fingerprint at that record number. */
export function checkAgainstChain(c: Checkpoint, publicKeyPem: string, chain: ChainPoint[]): Verdict {
  if (!checkSignature(c, publicKeyPem)) return { ok: false, why: "bad_signature" };
  const at = chain.find((point) => point.seq === c.seq);
  if (!at) return { ok: false, why: "chain_shorter_than_checkpoint" };
  return at.hash.toLowerCase() === c.hash.toLowerCase() ? { ok: true } : { ok: false, why: "history_changed" };
}
