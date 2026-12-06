import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import type { Vault } from "./evidence.server";
import { approvePayment, confirmPayment, instructPayment, matchInvoice, overview, recordBankReference, rejectPayment, requestPayment, sayWhy, sendThroughRail, submitInvoice } from "./payables.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const SYS = "55555555-5555-4555-8555-555555555555";
const REL = "44444444-4444-4444-8444-444444444444";
const APR = "66666666-6666-4666-8666-666666666666";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string; paymentState?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(submit_invoice|match_invoice|request_payment|approve_payment|reject_payment|instruct_payment|submit_payment_to_bank|confirm_payment|reconcile_payment)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.purchase_orders p join")) return { rows: [{ id: P, amount_minor: "58000000", description: "Two generators", name: "Okoro Supplies", verified_qty: 10 }] };
      if (text.includes("from core.invoices i")) return { rows: [{ id: P, invoice_no: "INV-1", quantity: 10, amount_minor: "58000000", state: "EXCEPTION", submitted_by: ME, description: "Two generators", name: "Okoro Supplies", reasons: ["invoiced_quantity_above_received"], pay_id: P, pay_state: "HELD", hold_reasons: ["invoice_exception"], pay_amount: "58000000", bank_reference: null, requested_by: ME, approved_by: null, instructed_by: null }] };
      if (text.includes("core.request_payment")) return { rows: [{ result: { state: "HELD" } }] };
      if (text.includes("core.confirm_payment")) return { rows: [{ id: "CONFIRMATION_MISMATCH" }] };
      if (text.includes("submit_evidence")) return { rows: [{ id: P }] };
      return { rows: [{ id: P }] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}
const vault = (): Vault => ({ async write() {}, async read() { return null; } });
const inv = { order: P, invoiceNo: "INV-1", quantity: "10", naira: "580,000", accountNo: "1012 345 678", name: "i.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.4 x") };

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  for (const bad of [{ ...inv, order: "x" }, { ...inv, invoiceNo: "" }, { ...inv, quantity: "0" }, { ...inv, naira: "lots" }, { ...inv, accountNo: "123" }, { ...inv, bytes: Buffer.from("<html>") }])
    assert.ok("error" in (await submitInvoice(company, "home", ME, bad, vault())));
  assert.ok("error" in (await matchInvoice(company, ME, "bad")));
  assert.ok("error" in (await requestPayment(company, ME, "bad")));
  assert.ok("error" in (await approvePayment(company, ME, P, "no")));
  assert.ok("error" in (await rejectPayment(company, ME, P, "")));
  assert.ok("error" in (await instructPayment(company, ME, "bad")));
  assert.ok("error" in (await recordBankReference(company, SYS, P, "abc", REL)));
  assert.ok("error" in (await confirmPayment(company, ME, P, { naira: "x", accountNo: "1012345678" })));
  assert.ok("error" in (await confirmPayment(company, ME, P, { naira: "580000", accountNo: "12" })));
  assert.deepEqual(log, []);
});

test("an invoice uploads the document first, then is recorded in kobo with the digits-only account", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await submitInvoice(company, "home", ME, inv, vault()), { ok: true, id: P });
  const upload = log.findIndex((line) => line.startsWith("core.submit_evidence"));
  const record = log.findIndex((line) => line.startsWith("core.submit_invoice"));
  assert.ok(upload >= 0 && record > upload);
  assert.ok(log[record].includes("58000000") && log[record].includes('"1012345678"'));
});

test("the bank reference is recorded by the system identity, not the person who tapped", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  await recordBankReference(company, SYS, P, "BNK-000123", REL);
  const line = log.find((l) => l.startsWith("core.submit_payment_to_bank"))!;
  assert.ok(line.includes(SYS) && line.includes(REL) && !line.includes(ME));
});

test("the requester and the approver cannot send or type the bank reference", async () => {
  const log: string[] = [];
  const client = {
    async query(text: string) {
      log.push(text);
      if (text.includes("requested_by, approved_by")) return { rows: [{ requested_by: ME, approved_by: APR }] };
      if (/submit_payment_to_bank|is_demo|from core\.payments/.test(text)) throw new Error("the bank step must not be reached");
      return { rows: [] };
    },
    release() {},
  };
  useCorePool({ query: client.query, connect: async () => client });
  const asRequester = await recordBankReference(company, SYS, P, "BNK-000123", ME);
  const asApprover = await recordBankReference(company, SYS, P, "BNK-000123", APR);
  const sent = await sendThroughRail(company, SYS, P, ME);
  assert.ok("error" in asRequester && /different person/.test(asRequester.error));
  assert.ok("error" in asApprover && /different person/.test(asApprover.error));
  assert.ok("error" in sent && /different person/.test(sent.error));
  assert.equal(log.some((line) => line.includes("submit_payment_to_bank")), false);
});

test("a request can come back held; a mismatch is reported, not hidden", async () => {
  useCorePool(fake([]));
  assert.deepEqual(await requestPayment(company, ME, P), { ok: true, state: "HELD" });
  assert.deepEqual(await confirmPayment(company, ME, P, { naira: "579,999.99", accountNo: "1012345678" }), { ok: true, state: "CONFIRMATION_MISMATCH" });
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "hold_not_released: the owner has not released the hold" }));
  const out = await approvePayment(company, ME, P, "goods verified and matched");
  assert.ok("error" in out && /owner has not released/.test(out.error) && !/hold_not_released/.test(out.error));
  useCorePool(fake([], { failWith: "account_changed_since_order: the supplier account is no longer the verified one" }));
  const moved = await instructPayment(company, ME, P);
  assert.ok("error" in moved && /Verify the new account/.test(moved.error));
  assert.match(sayWhy(new Error("odd at 10.0.0.1")), /Nothing was changed/);
});

test("the overview joins match reasons and the payment to each invoice", async () => {
  useCorePool(fake([]));
  const out = await overview(company, ME);
  assert.equal(out.orders[0].received, 10);
  assert.deepEqual(out.invoices[0].reasons, ["invoiced_quantity_above_received"]);
  assert.equal(out.invoices[0].payment?.state, "HELD");
  assert.equal(out.invoices[0].payment?.requestedByMe, true);
});
