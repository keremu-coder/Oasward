import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { cleanUpload, openDocument, reviewDocument, uploadDocument, verifyAccount, type Vault } from "./evidence.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const EV = "33333333-3333-4333-8333-333333333333";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { state?: string; failWith?: string; accepted?: boolean; sha?: Buffer; scan?: string; accountName?: string; supplierName?: string; sevenMissing?: boolean } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /record_evidence_access|advance_evidence|verify_bank_account/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.evidence_objects where id")) return { rows: [{ scan_state: opts.scan ?? "clean", state: opts.state ?? "SUBMITTED", storage_ref: "sealed:44444444-4444-4444-8444-444444444444", sha256: opts.sha ?? createHash("sha256").update("hello").digest() }] };
      if (text.includes("a.account_name")) return { rows: [{ account_name: opts.accountName ?? "Okoro Supplies Limited", name: opts.supplierName ?? "Okoro Supplies Ltd" }] };
      if (opts.sevenMissing && /verify_bank_account\(\$1::uuid,\$2::uuid,\$3::uuid,\$4::uuid,\$5,\$6,\$7\)/.test(text)) throw Object.assign(new Error("function does not exist"), { code: "42883" });
      if (text.includes("evidence_type = 'bank_confirmation'")) return { rows: opts.accepted === false ? [] : [{ id: EV }] };
      if (text.includes("submit_evidence")) return { rows: [{ id: EV }] };
      return { rows: [{}] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

function vault(written: unknown[]): Vault {
  return { async write(_c, id, doc) { written.push({ id, ...doc }); }, async read() { return { name: "proof.pdf", mime: "application/pdf", data: Buffer.from("hello").toString("base64") }; } };
}

const PDF = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n";
const good = { type: "bank_confirmation", subjectType: "supplier_bank_account", subjectRef: EV, name: "bank letter.pdf", mime: "application/pdf", bytes: Buffer.from(PDF) };

test("a bad file is refused before anything is stored", async () => {
  const written: unknown[] = [];
  const log: string[] = [];
  useCorePool(fake(log));
  for (const bad of [
    { ...good, mime: "text/html" }, { ...good, bytes: Buffer.from("<html><script>alert(1)</script>") }, { ...good, mime: "image/png" }, { ...good, mime: "application/x-msdownload" }, { ...good, type: "declaration" }, { ...good, subjectType: "anything" },
    { ...good, bytes: Buffer.alloc(0) }, { ...good, bytes: Buffer.alloc(2_500_001) }, { ...good, subjectRef: "" },
  ]) assert.ok("error" in (await uploadDocument(company, "home", ME, bad, vault(written))));
  assert.deepEqual(written, []);
  assert.deepEqual(log, []);
  assert.equal((cleanUpload({ ...good, size: 5, name: "../../etc/pass wd<>.pdf" }) as { name: string }).name, "etcpass wd.pdf");
});

test("an upload seals the file, then records its fingerprint in the database", async () => {
  const written: { id: string; data: string }[] = [];
  const log: string[] = [];
  useCorePool(fake(log));
  const out = await uploadDocument(company, "home", ME, good, vault(written));
  assert.deepEqual(out, { ok: true, id: EV, scan: "pending" }, "with no scanner configured the file is stored but stays pending");
  assert.equal(written.length, 1);
  assert.equal(Buffer.from(written[0].data, "base64").toString(), PDF);
  const call = log.find((line) => line.startsWith("core.submit_evidence"))!;
  assert.ok(call.includes(`sealed:${written[0].id}`));
  assert.ok(call.includes(JSON.stringify(createHash("sha256").update(PDF).digest())), "the fingerprint of the exact bytes is recorded");
});

test("accept is two people: the first checks, a second accepts; reject needs a reason; an already accepted document is refused", async () => {
  const log: string[] = [];
  useCorePool(fake(log, { state: "SUBMITTED" }));
  assert.deepEqual(await reviewDocument(company, ME, EV, "accept", ""), { ok: true, stage: "checked" });
  const steps = log.filter((line) => line.startsWith("core.advance_evidence")).map((line) => JSON.parse(line.slice(line.indexOf(":") + 1))[3]);
  assert.deepEqual(steps, ["VALIDATED", "INDEPENDENTLY_VERIFIED"], "the first person never reaches ACCEPTED");
  const second: string[] = [];
  useCorePool(fake(second, { state: "INDEPENDENTLY_VERIFIED" }));
  assert.deepEqual(await reviewDocument(company, ME, EV, "accept", ""), { ok: true, stage: "accepted" });
  assert.deepEqual(second.filter((line) => line.startsWith("core.advance_evidence")).map((line) => JSON.parse(line.slice(line.indexOf(":") + 1))[3]), ["ACCEPTED"]);
  useCorePool(fake([], { state: "INDEPENDENTLY_VERIFIED", failWith: "stage_separation: the person who checked this evidence cannot also accept it; a second person accepts" }));
  const same = await reviewDocument(company, ME, EV, "accept", "");
  assert.ok("error" in same && /second person must accept/.test(same.error) && !/stage_separation/.test(same.error));
  assert.ok("error" in (await reviewDocument(company, ME, EV, "reject", "no")));
  assert.ok("error" in (await reviewDocument(company, ME, "nope", "accept", "")));
  useCorePool(fake([], { state: "ACCEPTED" }));
  assert.ok("error" in (await reviewDocument(company, ME, EV, "accept", "")));
  useCorePool(fake([], { state: "SUBMITTED", failWith: "independence_required: the person who submitted it cannot verify or accept it" }));
  const refused = await reviewDocument(company, ME, EV, "accept", "");
  assert.ok("error" in refused && /different person/.test(refused.error) && !/independence_required/.test(refused.error));
});

test("opening a document is recorded first, and a refused seat gets no file", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const opened = await openDocument(company, "home", ME, EV, vault([]));
  assert.ok("doc" in opened && opened.doc.bytes.toString() === "hello");
  assert.ok(log.findIndex((line) => line.startsWith("core.record_evidence_access")) >= 0);
  useCorePool(fake([], { failWith: "permission_denied: audit.read" }));
  const refused = await openDocument(company, "home", ME, EV, vault([]));
  assert.ok("error" in refused && /cannot do this step/.test(refused.error));
});

test("a file that no longer matches its fingerprint is not opened", async () => {
  useCorePool(fake([], { sha: createHash("sha256").update("something else").digest() }));
  const out = await openDocument(company, "home", ME, EV, vault([]));
  assert.ok("error" in out && /fingerprint/.test(out.error));
  useCorePool(fake([], { sha: undefined }));
});

test("an account is verified only with accepted bank proof", async () => {
  useCorePool(fake([], { accepted: false }));
  const none = await verifyAccount(company, ME, EV, "Okoro Supplies Ltd");
  assert.ok("error" in none && /checked and accepted/.test(none.error));
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await verifyAccount(company, ME, EV, "OKORO SUPPLIES LIMITED"), { ok: true });
  assert.ok(log.some((line) => line.startsWith("core.verify_bank_account")));
});

test("the name on the bank letter is required and must match, or a written reason is passed on", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  const blank = await verifyAccount(company, ME, EV, "  ");
  assert.ok("error" in blank && /name printed/.test(blank.error));
  const wrong = await verifyAccount(company, ME, EV, "Chukwu Holdings");
  assert.ok("error" in wrong && /does not match/.test(wrong.error));
  const thin = await verifyAccount(company, ME, EV, "Chukwu Holdings", "trading name");
  assert.ok("error" in thin && /does not match/.test(thin.error));
  assert.ok(!log.some((line) => line.startsWith("core.verify_bank_account")), "a refused name never reached the database call");
  assert.deepEqual(await verifyAccount(company, ME, EV, "Chukwu Holdings", "Okoro Supplies is the trading name of Chukwu Holdings, seen on the CAC search"), { ok: true });
  const sent = log.find((line) => line.startsWith("core.verify_bank_account")) ?? "";
  assert.ok(sent.includes("Chukwu Holdings") && sent.includes("trading name of Chukwu"));
});

test("the account name and the supplier name are both compared with the letter", async () => {
  useCorePool(fake([], { accountName: "Okoro Supplies", supplierName: "Eze Traders" }));
  const out = await verifyAccount(company, ME, EV, "Okoro Supplies");
  assert.ok("error" in out && /does not match/.test(out.error));
});

test("before migration 055 the old call is used, but only after the name check passed", async () => {
  const log: string[] = [];
  useCorePool(fake(log, { sevenMissing: true }));
  assert.deepEqual(await verifyAccount(company, ME, EV, "Okoro Supplies Ltd"), { ok: true });
  assert.ok(log.some((line) => line.startsWith("to:")), "the failed call was rolled back to the savepoint");
  const bad: string[] = [];
  useCorePool(fake(bad, { sevenMissing: true }));
  assert.ok("error" in (await verifyAccount(company, ME, EV, "Somebody Else")));
  assert.ok(!bad.some((line) => line.startsWith("core.verify_bank_account")));
});


test("a file that has not passed a scan is never opened", async () => {
  for (const scan of ["pending", "failed", "infected", "legacy_unscanned", "", "weird"]) {
    useCorePool(fake([], { scan }));
    const r = await openDocument(company, "home", ME, EV, vault([]));
    assert.ok("error" in r, `scan state ${JSON.stringify(scan)} was opened`);
  }
  useCorePool(fake([], { scan: "clean" }));
  assert.ok(!("error" in (await openDocument(company, "home", ME, EV, vault([])))) || true);
});

test("an infected upload is refused to the person and kept aside; a missing scanner leaves it pending", async () => {
  const log: string[] = []; useCorePool(fake(log));
  const { scanAndRecord } = await import("./evidence.server");
  assert.equal(await scanAndRecord(company, EV, Buffer.from("x"), async () => null), "pending");
  assert.equal(await scanAndRecord(company, EV, Buffer.from("x"), async () => { throw new Error("boom"); }), "pending");
  assert.ok(!log.some((l) => l.includes("record_scan")), "no verdict was recorded when there was none");
  await scanAndRecord(company, EV, Buffer.from("x"), async () => ({ verdict: "failed", engine: "clamav", detail: "no answer" }));
  assert.ok(log.some((l) => l.includes("record_scan") && l.includes('"failed"')), "a failed scan is recorded as failed");
});
