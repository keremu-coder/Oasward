// Documents as evidence in `core`: upload (sealed file + a database record with its fingerprint), list, open (every opening is recorded),
// check-and-accept or reject, and use accepted bank proof to verify a supplier account. The database decides who may do what and that
// the checker is not the person who uploaded. This module checks the file, uses the restricted login, and says why in plain words.
import { createHash, randomUUID } from "node:crypto";
import { inspectBytes } from "./filecheck";
import { withTenant } from "./core.server";
import { nameMatch } from "./namematch";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";
import { scanFile, type Verdict } from "./scan.server";
import { serial } from "./store";

export const MAX_BYTES = 2_500_000;
export const MIME: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
export const TYPES = ["bank_confirmation", "external_document", "inspection", "physical_measurement", "independent_confirmation"] as const;
export const SUBJECTS = ["supplier_bank_account", "requisition", "delivery", "invoice", "payment", "stock_item", "asset", "worker", "casual_worker"] as const;

export type Vault = {
  write(company: string, id: string, doc: { name: string; mime: string; data: string }): Promise<void>;
  read(company: string, id: string): Promise<{ name: string; mime: string; data: string } | null>;
};
async function door(): Promise<Vault> {
  const mod = await import("./door.server");
  return { write: mod.writeDocument, read: mod.readDocument };
}

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  independence_required: "A different person must check this document.",
  bad_transition: "This document was already checked.",
  evidence_not_found: "That document was not found.",
  independent_evidence_required: "Bank proof must be checked and accepted by someone else first.",
  separation_of_duties: "A different person must do this step.",
  account_not_proposed: "This account was already decided.",
  name_mismatch: "The name on the bank letter does not match the account name and the supplier name. Check the letter, or give a written reason of at least 20 characters.",
  letter_name_required: "Type the name printed on the bank letter.",
  evidence_not_scanned: "This file has not passed a virus scan yet, so it cannot be checked or accepted.",
  stage_separation: "You already checked this document. A second person must accept it.",
  evidence_reuse_unresolved: "This exact file was recorded before, for something else. A second person must say whether that is fine before it is accepted.",
  owner_acceptance_required: "This document arrived while an investigation was open on what it is about. Only the owner can accept it.",
  evidence_duplicate: "This exact file is already recorded for this item. Use the existing record, or upload a different file.",
  evidence_future_dated: "The date on this document is in the future. Check the date and try again.",
  evidence_superseded: "A newer document replaced this one. Review the newer one.",
  evidence_already_used: "This document already backs another record. Each record needs its own document.",
  evidence_wrong_subject: "This document is about something else, so it cannot back this record.",
  evidence_rejected: "This document was rejected, so it cannot back a record.",
  evidence_infected: "This file did not pass the virus scan.",
  owner_authority_required: "Only the owner can do this.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

/** The first bytes must match the type the phone says, so a web page cannot be filed as a picture. */
function looksLike(mime: string, bytes: Buffer): boolean {
  if (mime === "application/pdf") return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Upload = { type: unknown; subjectType: unknown; subjectRef: unknown; name: unknown; mime: unknown; bytes: Buffer };

export function cleanUpload(input: Omit<Upload, "bytes"> & { size: number }): { type: string; subjectType: string; subjectRef: string; name: string; mime: string } | { error: string } {
  const type = TYPES.find((item) => item === input.type);
  const subjectType = SUBJECTS.find((item) => item === input.subjectType);
  if (!type || !subjectType) return { error: "Choose what this document is for." };
  const subjectRef = String(input.subjectRef ?? "").trim();
  if (subjectRef.length < 1 || subjectRef.length > 80) return { error: "Choose what this document is for." };
  const mime = String(input.mime ?? "");
  if (!MIME[mime]) return { error: "Use a PDF, a JPG or a PNG." };
  if (!Number.isFinite(input.size) || input.size < 1) return { error: "The file is empty." };
  if (input.size > MAX_BYTES) return { error: "The file is too big. Keep it under 2.5 MB (take the photo at a lower quality)." };
  const name = String(input.name ?? "document").replace(/[^\w.\- ]/g, "").replace(/^\.+/, "").slice(0, 80) || "document";
  return { type, subjectType, subjectRef, name, mime };
}

export async function uploadDocument(company: Owner, key: string, me: string, input: Upload, vault?: Vault, scanner?: (bytes: Buffer, demo: boolean) => Promise<Verdict | null>): Promise<{ ok: true; id: string; scan: string } | { error: string }> {
  const clean = cleanUpload({ ...input, size: input.bytes.length });
  if ("error" in clean) return clean;
  if (!looksLike(clean.mime, input.bytes)) return { error: "That file is not really a " + MIME[clean.mime].toUpperCase() + ". Choose the right file." };
  // Look inside the file: malformed, cut short, a picture far bigger than its size suggests, a PDF with scripts, or a compressed bomb. Refused before storing.
  const inside = inspectBytes(clean.mime, input.bytes);
  if (!inside.ok) return { error: "This file was not accepted: " + inside.reason + "." };
  const docs = vault ?? (await door());
  const doc = randomUUID();
  const sha = createHash("sha256").update(input.bytes).digest();
  try {
    const id = await serial(async () => {
      await docs.write(key, doc, { name: clean.name, mime: clean.mime, data: input.bytes.toString("base64") });
      return withTenant(company.tenant, async (db) => {
        const out = await db.query("select core.submit_evidence($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,now(),$10,$11,$12) as id",
          [company.tenant, me, null, clean.subjectType, clean.subjectRef, clean.type, "uploaded from a seat", "sealed:" + doc, sha, null, "", "documents-screen"]);
        return String(out.rows[0].id);
      });
    })();
    // The persisted file remains quarantined while the scanner answers; no legacy lease is held during external I/O.
    const scan = await scanAndRecord(company, id, input.bytes, scanner);
    if (scan === "infected") return { error: "This file was blocked: the virus scanner found a threat in it. It was kept aside and cannot be opened. Ask for a clean copy." };
    return { ok: true, id, scan };
  } catch (error) {
    // The same person sending the same file for the same subject again (a retry after a refusal further on) gets the record they already made.
    // The database still refuses the same file from anyone else. (The sealed copy just written stays unreferenced; it is never linked to a record.)
    if (String((error as Error)?.message ?? "").includes("evidence_duplicate")) {
      try {
        const again = await withTenant(company.tenant, async (db) => (await db.query(
          "select id::text as id, scan_state from core.evidence_objects where subject_type = $1 and subject_ref = $2 and sha256 = $3 and submitted_by = $4::uuid and state <> 'REJECTED' and scan_state <> 'infected' order by created_at limit 1",
          [clean.subjectType, clean.subjectRef, sha, me])).rows[0]);
        if (again) return { ok: true, id: String(again.id), scan: String(again.scan_state) };
      } catch { /* fall through to the plain refusal */ }
    }
    return { error: sayWhy(error) };
  }
}

/** Scan a stored file and record the verdict. With no scanner the file stays pending (quarantined). A scan that cannot finish is recorded as failed, never as clean. */
export async function scanAndRecord(company: Owner, id: string, bytes: Buffer, scanner: (bytes: Buffer, demo: boolean) => Promise<Verdict | null> = scanFile): Promise<string> {
  try {
    const demo = await withTenant(company.tenant, async (db) => (await db.query("select core.is_demo($1::uuid) as demo", [company.tenant])).rows[0]?.demo === true);
    const v = await scanner(bytes, demo);
    if (!v) return "pending";
    return await withTenant(company.tenant, async (db) => String((await db.query("select core.record_scan($1::uuid,$2::uuid,$3,$4,$5,$6) as state", [company.tenant, id, v.verdict, v.engine, v.version ?? null, v.detail])).rows[0].state));
  } catch {
    return "pending";
  }
}

export type Doc = { id: string; type: string; state: string; scan: string; by: string; mine: boolean };

export const SCAN_WORDS: Record<string, string> = {
  pending: "Waiting for a virus scan. It cannot be opened or accepted yet.",
  failed: "The virus scan did not finish. It cannot be opened or accepted until it is scanned again.",
  infected: "A virus scanner found a threat. It is kept aside and cannot be opened.",
  legacy_unscanned: "Stored before scanning began. It must be scanned before it can be opened.",
};

export async function listDocuments(company: Owner, me: string, subjectType: string, subjectRef: string): Promise<Doc[]> {
  return withTenant(company.tenant, async (db) => {
    const out = await db.query(
      `select e.id, e.evidence_type, e.state, e.scan_state, e.submitted_by, i.display_name from core.evidence_objects e join core.identities i on i.id = e.submitted_by
        where e.subject_type = $1 and e.subject_ref = $2 order by e.event_at`, [subjectType, subjectRef]);
    return out.rows.map((row) => ({ id: String(row.id), type: String(row.evidence_type), state: String(row.state), scan: String(row.scan_state), by: String(row.display_name), mine: String(row.submitted_by) === me }));
  });
}

/** Opens a document. The database records who looked, and refuses a seat that may not look. */
export async function openDocument(company: Owner, key: string, me: string, id: string, vault?: Vault): Promise<{ doc: { name: string; mime: string; bytes: Buffer } } | { error: string }> {
  if (!UUID.test(id)) return { error: WORDS.evidence_not_found };
  try {
    const ref = await withTenant(company.tenant, async (db) => {
      await db.query("select core.record_evidence_access($1::uuid,$2::uuid,$3::uuid,$4,$5)", [company.tenant, id, me, "reviewing the document", "documents-screen"]);
      const out = await db.query("select storage_ref, sha256, scan_state from core.evidence_objects where id = $1::uuid", [id]);
      return { ref: String(out.rows[0]?.storage_ref ?? ""), sha: out.rows[0]?.sha256 as Buffer | undefined, scan: String(out.rows[0]?.scan_state ?? "") };
    });
    if (!ref.ref.startsWith("sealed:")) return { error: "This document is not stored here." };
    // Quarantine: only a file a scanner called clean is opened. Anything else, including no answer, stays closed.
    if (ref.scan !== "clean") return { error: SCAN_WORDS[ref.scan] ?? "This file has not passed a virus scan, so it was not opened." };
    const doc = await (vault ?? (await door())).read(key, ref.ref.slice(7));
    if (!doc) return { error: "The file could not be found." };
    const bytes = Buffer.from(doc.data, "base64");
    // Fail closed: the file must match the fingerprint taken at upload.
    if (!ref.sha || !createHash("sha256").update(bytes).digest().equals(Buffer.from(ref.sha))) return { error: "This file does not match the fingerprint taken when it was uploaded, so it was not opened." };
    return { doc: { name: doc.name, mime: doc.mime, bytes } };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/**
 * Accept is two people. The first person to press it runs the checking steps (validated, independently verified) and the document shows as checked;
 * a second person, who did not upload or check it, accepts it. The database enforces this; here it only picks the steps. Reject needs a reason.
 */
export async function reviewDocument(company: Owner, me: string, id: string, decision: unknown, note: unknown): Promise<{ ok: true; stage?: "checked" | "accepted" | "rejected" } | { error: string }> {
  if (!UUID.test(id)) return { error: WORDS.evidence_not_found };
  if (decision !== "accept" && decision !== "reject") return { error: "Choose accept or reject." };
  const why = String(note ?? "").trim();
  if (decision === "reject" && why.length < 5) return { error: "Say why you reject it, in a few words." };
  try {
    let stage: "checked" | "accepted" | "rejected" = "rejected";
    await withTenant(company.tenant, async (db) => {
      const row = await db.query("select state from core.evidence_objects where id = $1::uuid", [id]);
      const state = String(row.rows[0]?.state ?? "");
      const order = ["SUBMITTED", "VALIDATED", "INDEPENDENTLY_VERIFIED", "ACCEPTED"];
      const at = order.indexOf(state);
      if (at < 0 || at === order.length - 1) throw new Error("bad_transition: already checked");
      const steps = decision === "reject" ? ["REJECTED"] : at < 2 ? order.slice(at + 1, 3) : ["ACCEPTED"];
      if (decision === "accept") stage = at < 2 ? "checked" : "accepted";
      for (const to of steps) await db.query("select core.advance_evidence($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, id, me, to, why || "checked on the documents screen", "documents-screen"]);
    });
    return { ok: true, stage };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/**
 * Verifies a supplier account using the bank proof that was accepted for it. The verifier types the name printed on the bank letter; it has to match the
 * account name and the supplier name, or a written reason of at least 20 characters is recorded with the verification.
 */
export async function verifyAccount(company: Owner, me: string, account: string, letterName?: unknown, exception?: unknown): Promise<{ ok: true } | { error: string }> {
  if (!UUID.test(account)) return { error: "That account was not found." };
  const letter = String(letterName ?? "").trim().slice(0, 120);
  const why = String(exception ?? "").trim().slice(0, 300);
  if (!letter) return { error: WORDS.letter_name_required };
  try {
    await withTenant(company.tenant, async (db) => {
      const found = await db.query("select id from core.evidence_objects where subject_type = 'supplier_bank_account' and subject_ref = $1 and evidence_type = 'bank_confirmation' and state = 'ACCEPTED' order by event_at desc limit 1", [account]);
      if (!found.rows[0]) throw new Error("independent_evidence_required: none accepted");
      // The same rule the database applies, checked here first so a company whose database has not taken migration 055 yet is still held to it.
      const names = await db.query("select a.account_name, s.name from core.supplier_bank_accounts a join core.suppliers s on s.id = a.supplier_id and s.tenant_id = a.tenant_id where a.id = $1::uuid", [account]);
      const row = names.rows[0];
      if (!row) throw new Error("account_not_found");
      if (!(nameMatch(letter, String(row.account_name ?? "")) && nameMatch(letter, String(row.name ?? ""))) && why.length < 20) throw new Error("name_mismatch");
      await db.query("savepoint verify_account");
      try {
        await db.query("select core.verify_bank_account($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7)", [company.tenant, me, account, String(found.rows[0].id), "documents-screen", letter, why || null]);
      } catch (error) {
        // Before migration 055 the seven-argument form does not exist. The five-argument form is used then, after the check above.
        if ((error as { code?: unknown } | null)?.code !== "42883") throw error;
        await db.query("rollback to savepoint verify_account");
        await db.query("select core.verify_bank_account($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [company.tenant, me, account, String(found.rows[0].id), "documents-screen"]);
      }
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/** Scan a file again: the ones still pending, failed or stored before scanning began. Needs the re-scan permission; the database checks it. */
export async function rescanDocument(company: Owner, key: string, me: string, id: string, vault?: Vault, scanner?: (bytes: Buffer, demo: boolean) => Promise<Verdict | null>): Promise<{ ok: true; scan: string } | { error: string }> {
  if (!UUID.test(id)) return { error: WORDS.evidence_not_found };
  try {
    const row = await withTenant(company.tenant, async (db) => {
      const allowed = await db.query("select evidence_id from core.files_to_scan($1::uuid,$2::uuid) where evidence_id = $3::uuid", [company.tenant, me, id]);
      if (!allowed.rows[0]) return null;
      return String((await db.query("select storage_ref from core.evidence_objects where id = $1::uuid", [id])).rows[0]?.storage_ref ?? "");
    });
    if (!row || !row.startsWith("sealed:")) return { error: "That file does not need a scan." };
    const doc = await (vault ?? (await door())).read(key, row.slice(7));
    if (!doc) return { error: "The file could not be found." };
    const scan = await scanAndRecord(company, id, Buffer.from(doc.data, "base64"), scanner);
    return { ok: true, scan };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}
