// Turns the signed-checkpoint library into a control: read this company's chain head, sign it with a key the database
// does not hold, and later compare a kept copy with the live chain. Nothing here writes the signature into the database.
import { createPrivateKey, createPublicKey } from "crypto";
import type { Owner } from "./support.server";
import { withTenant } from "./core.server";
import { checkAgainstChain, checkSignature, signCheckpoint, type Checkpoint } from "./checkpoint";

type Env = Record<string, string | undefined>;
type Poster = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal; redirect: "manual" }) => Promise<{ ok: boolean; status: number }>;

const SEAL_GAP_MS = 30_000;
const lastSeal = new Map<string, number>();

function brokenAt(value: unknown): number | null | "bad" {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n >= 1 ? n : "bad";
}

function headOf(row: Record<string, unknown> | undefined): { seq: number; hash: string } | null | "bad" {
  if (!row) return null;
  const seq = typeof row.seq === "number" ? row.seq : typeof row.seq === "string" ? Number(row.seq) : NaN;
  const hash = typeof row.hash === "string" ? row.hash.toLowerCase() : "";
  if (!Number.isSafeInteger(seq) || seq < 1 || !/^[0-9a-f]{64}$/.test(hash)) return "bad";
  return { seq, hash };
}

function privatePem(value: string | undefined): string | null {
  const pem = (value ?? "").replace(/\\n/g, "\n").trim();
  if (!pem.includes("PRIVATE KEY")) return null;
  try {
    createPrivateKey(pem);
    return pem;
  } catch {
    return null;
  }
}

function publicPem(pem: string): string {
  const exported = createPublicKey(createPrivateKey(pem)).export({ type: "spki", format: "pem" });
  return typeof exported === "string" ? exported : exported.toString();
}

function keyIdOf(value: string | undefined): string | null {
  if (value === undefined || value.trim() === "") return "anchor-1";
  const id = value.trim();
  return /^[A-Za-z0-9._-]{1,40}$/.test(id) ? id : null;
}

function httpsUrl(value: string | undefined): string | null | "bad" {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return "bad";
    return url.toString();
  } catch {
    return "bad";
  }
}

function asCheckpoint(value: unknown): Checkpoint | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.company !== "string" || typeof row.hash !== "string" || typeof row.at !== "string" || typeof row.keyId !== "string" || typeof row.signature !== "string") return null;
  if (typeof row.seq !== "number") return null;
  return { company: row.company, seq: row.seq, hash: row.hash, at: row.at, keyId: row.keyId, signature: row.signature };
}

const defaultPost: Poster = async (url, init) => {
  const res = await fetch(url, init);
  return { ok: res.ok, status: res.status };
};

export type Seal = { receipt: Checkpoint; copied: boolean; note: string };
export type Check = { verdict: "intact" | "rewritten" | "missing" | "forged"; chainBrokenAt: number | null; note: string };

/**
 * Sign the latest audit entry. Refuses a broken chain, so a signature cannot bless one.
 * An external copy is attempted only when OASWARD_AUDIT_ANCHOR_URL is https. The receipt is still returned if that copy fails.
 */
export async function sealAuditHead(company: Owner, opts: { env?: Env; now?: Date; post?: Poster } = {}): Promise<Seal | { error: string }> {
  const env = opts.env ?? process.env;
  const pem = privatePem(env.OASWARD_AUDIT_ANCHOR_KEY);
  if (!pem) return { error: "The audit anchor key is not set, or it is not a private key. Nothing was signed." };
  const keyId = keyIdOf(env.OASWARD_AUDIT_ANCHOR_KEY_ID);
  if (!keyId) return { error: "The anchor key id is not usable. Nothing was signed." };
  const now = opts.now ?? new Date();
  const atMs = now.getTime();
  if (!Number.isFinite(atMs)) return { error: "The clock did not answer. Nothing was signed." };
  const previous = lastSeal.get(company.tenant) ?? 0;
  if (atMs - previous < SEAL_GAP_MS) return { error: "A receipt was just signed for this company. Wait half a minute before signing another." };
  let head: { seq: number; hash: string };
  try {
    const read = await withTenant(company.tenant, async (db) => {
      const chain = await db.query("select core.verify_audit_chain($1::uuid) as broken", [company.tenant]);
      if (!chain.rows[0] || !("broken" in chain.rows[0])) return { ok: false as const, error: "The audit chain check did not answer in the expected form. Nothing was signed." };
      const broken = brokenAt(chain.rows[0].broken);
      if (broken === "bad") return { ok: false as const, error: "The audit chain check did not answer in the expected form. Nothing was signed." };
      if (broken !== null) return { ok: false as const, error: `The audit chain is already broken at entry ${broken}. Nothing was signed, because a signature would bless it.` };
      const top = await db.query("select seq, encode(hash, 'hex') as hash from core.audit_events where tenant_id = $1::uuid order by seq desc limit 1", [company.tenant]);
      return { ok: true as const, head: headOf(top.rows[0]) };
    });
    if (!read.ok) return { error: read.error };
    if (read.head === "bad") return { error: "The audit head was not in the expected form. Nothing was signed." };
    if (read.head === null) return { error: "There is no audit history to anchor yet." };
    head = read.head;
  } catch {
    return { error: "The database did not answer. Nothing was signed." };
  }
  let receipt: Checkpoint;
  try {
    receipt = signCheckpoint({ company: company.tenant.toLowerCase(), seq: head.seq, hash: head.hash, at: now.toISOString(), keyId }, pem);
  } catch {
    return { error: "The receipt could not be signed. Nothing was signed." };
  }
  lastSeal.set(company.tenant, atMs);
  const url = httpsUrl(env.OASWARD_AUDIT_ANCHOR_URL);
  if (url === "bad") return { receipt, copied: false, note: "The receipt was signed here. The external log address is not an https address with no password in it, so nothing was sent. Keep this receipt somewhere this database cannot change." };
  if (!url) return { receipt, copied: false, note: "The receipt was signed here. No external log is configured, so keep this receipt somewhere this database cannot change. A copy left only in this database can be rewritten with the database." };
  const token = (env.OASWARD_AUDIT_ANCHOR_TOKEN ?? "").trim();
  if (env.OASWARD_AUDIT_ANCHOR_TOKEN !== undefined && token !== "" && token.length < 16) {
    return { receipt, copied: false, note: "The receipt was signed here. The external log token is too short, so nothing was sent. Keep this receipt somewhere this database cannot change." };
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const sent = await (opts.post ?? defaultPost)(url, { method: "POST", headers, body: JSON.stringify(receipt), signal: AbortSignal.timeout(8000), redirect: "manual" });
    if (!sent.ok) return { receipt, copied: false, note: "The receipt was signed here, but the external log did not accept the copy. Keep this receipt yourself." };
    return { receipt, copied: true, note: "The receipt was signed here and the external log accepted a copy. Keep your own copy as well. This does not prove later entries." };
  } catch {
    return { receipt, copied: false, note: "The receipt was signed here, but the external log could not be reached. Keep this receipt yourself." };
  }
}

/** Check a receipt the caller kept. The live chain is read only after the signature is accepted, and only for this company. */
export async function checkAuditReceipt(company: Owner, receipt: unknown, opts: { env?: Env } = {}): Promise<Check | { error: string }> {
  const env = opts.env ?? process.env;
  const current = privatePem(env.OASWARD_AUDIT_ANCHOR_KEY);
  const older = privatePem(env.OASWARD_AUDIT_ANCHOR_KEY_OLD);
  const keys = [current, older].filter((pem): pem is string => Boolean(pem));
  if (keys.length === 0) return { error: "The audit anchor key is not set, so this receipt cannot be checked here." };
  const signed = asCheckpoint(receipt);
  const matched = signed ? keys.find((pem) => checkSignature(signed, publicPem(pem))) : undefined;
  if (!signed || !matched) return { verdict: "forged", chainBrokenAt: null, note: "That receipt was not signed by this installation's anchor key." };
  if (signed.company.toLowerCase() !== company.tenant.toLowerCase()) return { error: "This receipt is for a different company." };
  const pub = publicPem(matched);
  try {
    return await withTenant(company.tenant, async (db) => {
      const chain = await db.query("select core.verify_audit_chain($1::uuid) as broken", [company.tenant]);
      if (!chain.rows[0] || !("broken" in chain.rows[0])) {
        return { verdict: "rewritten" as const, chainBrokenAt: null, note: "The chain check did not answer, so this receipt was not treated as intact." };
      }
      const broken = brokenAt(chain.rows[0].broken);
      if (broken === "bad") return { verdict: "rewritten" as const, chainBrokenAt: null, note: "The chain check did not answer in the expected form, so this receipt was not treated as intact." };
      const row = await db.query("select seq, encode(hash, 'hex') as hash from core.audit_events where tenant_id = $1::uuid and seq = $2::bigint", [company.tenant, signed.seq]);
      const live = headOf(row.rows[0]);
      const compared = checkAgainstChain(signed, pub, live && live !== "bad" ? [live] : []);
      const verdict = compared.ok ? "intact" : compared.why === "history_changed" ? "rewritten" : "missing";
      const base = verdict === "intact"
        ? "The entry this receipt covers is unchanged. Later entries are not covered by this receipt."
        : verdict === "rewritten"
          ? "The entry this receipt covers is no longer the same. Treat the books as rewritten back to that point."
          : "The entry this receipt covers is not in the chain.";
      const extra = broken !== null ? ` The chain itself does not verify (first problem at entry ${broken}).` : "";
      return { verdict, chainBrokenAt: broken, note: base + extra };
    });
  } catch {
    return { error: "The database did not answer. The receipt was not compared." };
  }
}
