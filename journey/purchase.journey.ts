// The complete purchase journey, signed in as the real seats, through the real route handlers and a real Postgres with every migration applied.
// It is a route-level journey, not a browser click-through: it proves the server and database rules, not the screens.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { boot, form, EICAR, type Who } from "./harness";

let h: Awaited<ReturnType<typeof boot>>;
const S: Record<string, string> = {};
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

before(async () => { h = await boot(); });

async function ok(label: string, r: Promise<{ status: number; body: Record<string, any> }>) {
  const got = await r;
  assert.equal(got.status, 200, `${label}: expected 200, got ${got.status} ${JSON.stringify(got.body)}`);
  return got.body;
}
const post = (route: any, path: string, who: Who | null, body: unknown, extra?: Record<string, string>) => h.call(route.POST, "POST", path, who, body, extra);

test("1. owner and each seat can sign in and see only their own seat", async () => {
  for (const who of ["owner", "amaka", "chinedu", "tunde", "ibrahim", "fatima", "second", "site2"] as Who[]) {
    const r = await h.call(h.routes.me.GET, "GET", "/api/core/me", who);
    assert.equal(r.status, 200, `${who}: ${JSON.stringify(r.body)}`);
  }
});

const P = "/api/core/purchasing", SU = "/api/core/suppliers", EV = "/api/core/evidence", OR = "/api/core/orders", PA = "/api/core/payables";
const get = async (route: any, path: string, who: Who) => (await ok(`GET ${path}`, h.call(route.GET, "GET", path, who))) as Record<string, any>;
const doc = (text = "scanned document, page 1") => ({ name: "proof.pdf", type: "application/pdf", text: "%PDF-1.4\n% fixture padding: the file check refuses anything under 40 bytes\n" + text + "\n%%EOF" });

test("2. a budget, then a purchase request that only someone else can approve", async () => {
  await ok("budget", post(h.routes.purchasing, P, "owner", { action: "budget", name: "Site works 2026", naira: "50,000,000", from: day(-30), to: day(300) }));
  S.budget = (await get(h.routes.purchasing, P, "owner")).budgets[0].id;
  await ok("request", post(h.routes.purchasing, P, "site2", { action: "request", description: "200 bags of cement for the block works", naira: "1,200,000", budget: S.budget }));
  S.req = (await get(h.routes.purchasing, P, "site2")).requests[0].id;
  const self = await post(h.routes.purchasing, P, "site2", { action: "decide", id: S.req, decision: "approve", reason: "I approve my own request" });
  assert.equal(self.status, 400, "the requester must not be able to approve their own request");
  const quiet = await post(h.routes.purchasing, P, "ibrahim", { action: "decide", id: S.req, decision: "approve", reason: "auditor approving" });
  assert.equal(quiet.status, 400, "an auditor seat must not approve a purchase");
  await ok("approve", post(h.routes.purchasing, P, "owner", { action: "decide", id: S.req, decision: "approve", reason: "Within the block works budget" }));
  assert.equal((await get(h.routes.purchasing, P, "owner")).requests[0].state, "APPROVED");
});

test("3. a supplier is proposed by one seat and verified by another; its bank account needs independent bank proof", async () => {
  await ok("propose", post(h.routes.suppliers, SU, "chinedu", { action: "propose", name: "Delta Cement Ltd", registration: "RC 123456", tax: "TIN 998877" }));
  S.supplier = (await get(h.routes.suppliers, SU, "chinedu")).suppliers[0].id;
  const self = await post(h.routes.suppliers, SU, "chinedu", { action: "verify", supplier: S.supplier });
  assert.equal(self.status, 400, "the proposer must not verify their own supplier");
  await ok("verify", post(h.routes.suppliers, SU, "amaka", { action: "verify", supplier: S.supplier }));
  await ok("account", post(h.routes.suppliers, SU, "chinedu", { action: "account", supplier: S.supplier, bank: "Journey Test Bank", accountNo: "0123456789", accountName: "Delta Cement Ltd" }));
  S.account = (await get(h.routes.suppliers, SU, "chinedu")).suppliers[0].accounts[0].id;
  // using the account before it is verified must fail later; here, bank proof first
  const up = await ok("upload bank proof", h.call(h.routes.evidence.POST, "POST", EV, "amaka", form({ type: "bank_confirmation", subjectType: "supplier_bank_account", subjectRef: S.account }, doc())));
  S.proof = up.id;
  assert.equal(up.scan, "clean", "the stand-in scanner should clear an ordinary file");
  const early = await h.call(h.routes.evidence.PUT, "PUT", EV, "second", { action: "verifyAccount", account: S.account, letterName: "Delta Cement Ltd" });
  assert.equal(early.status, 400, "an account cannot be verified before the bank proof is reviewed");
  const selfReview = await h.call(h.routes.evidence.PUT, "PUT", EV, "amaka", { id: S.proof, decision: "accept", note: "I accept my own upload" });
  assert.equal(selfReview.status, 400, "the uploader must not review their own proof");
  await ok("review", h.call(h.routes.evidence.PUT, "PUT", EV, "ibrahim", { id: S.proof, decision: "accept", note: "Matches the bank letter" }));
  await ok("final accept", h.call(h.routes.evidence.PUT, "PUT", EV, "owner", { id: S.proof, decision: "accept", note: "Second person accepts the checked bank proof" }));
  const noName = await h.call(h.routes.evidence.PUT, "PUT", EV, "second", { action: "verifyAccount", account: S.account });
  assert.equal(noName.status, 400, "the name on the bank letter is required");
  const wrongName = await h.call(h.routes.evidence.PUT, "PUT", EV, "second", { action: "verifyAccount", account: S.account, letterName: "Somebody Else Holdings" });
  assert.equal(wrongName.status, 400, "a letter in a different name does not verify the account");
  await ok("verify account", h.call(h.routes.evidence.PUT, "PUT", EV, "second", { action: "verifyAccount", account: S.account, letterName: "DELTA CEMENT LIMITED" }));
});

test("4. a quotation, then a purchase order that someone else approves", async () => {
  const noDecl = await h.call(h.routes.purchasing.POST, "POST", P, "chinedu", form({ requisition: S.req, supplier: S.supplier, naira: "1,150,000", validUntil: day(30) }, doc("quotation from Delta Cement")));
  assert.equal(noDecl.status, 400, "a quotation cannot be recorded before the buyer declares any link to the supplier");
  await ok("declare", post(h.routes.suppliers, SU, "chinedu", { action: "declare", supplier: S.supplier, relationship: "none", note: "" }));
  const q = await ok("quote", h.call(h.routes.purchasing.POST, "POST", P, "chinedu", form({ requisition: S.req, supplier: S.supplier, naira: "1,150,000", validUntil: day(30) }, doc("quotation from Delta Cement"))));
  assert.ok(q.ok);
  S.quote = (await get(h.routes.orders, OR, "chinedu")).ready[0].quotations[0].id;
  const thin = await post(h.routes.orders, OR, "chinedu", { action: "order", requisition: S.req, supplier: S.supplier, quotation: S.quote, naira: "1,150,000" });
  assert.equal(thin.status, 400, "one quotation without a written reason must not be enough");
  await ok("order", post(h.routes.orders, OR, "chinedu", { action: "order", requisition: S.req, supplier: S.supplier, quotation: S.quote, naira: "1,150,000", soleReason: "Only supplier in the area that stocks this grade of cement" }));
  S.order = (await get(h.routes.orders, OR, "chinedu")).orders[0].id;
  const self = await post(h.routes.orders, OR, "chinedu", { action: "decide", id: S.order, decision: "approve", reason: "my own order" });
  assert.equal(self.status, 400, "the person who raised an order must not approve it");
  const undeclared = await post(h.routes.orders, OR, "owner", { action: "decide", id: S.order, decision: "approve", reason: "Quote is in line with the budget" });
  assert.equal(undeclared.status, 400, "an approver must declare any link to the supplier before approving its order");
  await ok("declare (approver)", post(h.routes.suppliers, SU, "owner", { action: "declare", supplier: S.supplier, relationship: "none", note: "" }));
  await ok("approve order", post(h.routes.orders, OR, "owner", { action: "decide", id: S.order, decision: "approve", reason: "Quote is in line with the budget" }));
  assert.equal((await get(h.routes.orders, OR, "owner")).orders[0].state, "APPROVED");
});

test("5. delivery: authorised, gate-logged, counted with independent evidence, then received", async () => {
  await ok("authorize", post(h.routes.orders, OR, "owner", { action: "authorize", order: S.order, qty: 200, expectedOn: day(2), carrier: "Delta Haulage" }));
  S.delivery = (await get(h.routes.orders, OR, "owner")).orders[0].delivery.id;
  const noPhoto = await post(h.routes.orders, OR, "site2", { action: "gate", delivery: S.delivery, vehicle: "ABC-123-XY" });
  assert.equal(noPhoto.status, 400, "arrival cannot be recorded without a timestamped photo of the offloaded goods");
  const photo = await ok("gate photo", h.call(h.routes.evidence.POST, "POST", EV, "site2", form({ type: "inspection", subjectType: "delivery", subjectRef: S.delivery }, doc("photo of the offloaded bags"))));
  await ok("gate", post(h.routes.orders, OR, "site2", { action: "gate", delivery: S.delivery, vehicle: "ABC-123-XY", photo: photo.id }));
  const early = await post(h.routes.orders, OR, "tunde", { action: "receive", delivery: S.delivery, qty: 200 });
  assert.equal(early.status, 400, "goods cannot be received before the count is verified");
  const up = await ok("count evidence", h.call(h.routes.evidence.POST, "POST", EV, "second", form({ type: "physical_measurement", subjectType: "delivery", subjectRef: S.delivery }, doc("count sheet, 200 bags"))));
  const selfReview = await h.call(h.routes.evidence.PUT, "PUT", EV, "second", { id: up.id, decision: "accept", note: "my own count" });
  assert.equal(selfReview.status, 400, "the person who counted must not review their own count sheet");
  await ok("review count", h.call(h.routes.evidence.PUT, "PUT", EV, "ibrahim", { id: up.id, decision: "accept", note: "Count sheet matches the gate log" }));
  await ok("final accept count", h.call(h.routes.evidence.PUT, "PUT", EV, "owner", { id: up.id, decision: "accept", note: "Second person accepts the checked count sheet" }));
  await ok("verify count", post(h.routes.orders, OR, "ibrahim", { action: "count", delivery: S.delivery, qty: 200 }));
  await ok("receive", post(h.routes.orders, OR, "tunde", { action: "receive", delivery: S.delivery, qty: 200 }));
  const o = (await get(h.routes.orders, OR, "owner")).orders[0];
  assert.equal(o.delivery.receivedQty, 200);
});

test("6. invoice, three-way match, payment request, approval, instruction, bank reference, confirmation, reconciliation", async () => {
  const before = await get(h.routes.payables, PA, "amaka");
  assert.equal(before.rail.mode, "manual", "a real company must be on the manual rail: payments are not verified by a bank");
  // First an invoice quoting an account the company never verified.
  await ok("bad invoice", h.call(h.routes.payables.POST, "POST", PA, "amaka", form({ order: S.order, invoiceNo: "DC-0001", quantity: "200", naira: "1,150,000", accountNo: "9999999999", name: "Delta Cement Ltd" }, doc("invoice DC-0001"))));
  let invs = (await get(h.routes.payables, PA, "amaka")).invoices;
  const bad = invs.find((x: any) => x.invoiceNo === "DC-0001");
  await ok("match bad", post(h.routes.payables, PA, "ibrahim", { action: "match", invoice: bad.id }));
  const bad2 = (await get(h.routes.payables, PA, "amaka")).invoices.find((x: any) => x.invoiceNo === "DC-0001");
  console.log("bad invoice after match:", bad2.state, JSON.stringify(bad2.reasons));
  const badPay = await post(h.routes.payables, PA, "second", { action: "request", invoice: bad.id });
  console.log("bad payment request:", badPay.status);
  const heldInv = (await get(h.routes.payables, PA, "second")).invoices.find((x: any) => x.invoiceNo === "DC-0001");
  console.log("bad payment:", JSON.stringify(heldInv.payment));
  if (heldInv.payment) {
    const pushed = await post(h.routes.payables, PA, "owner", { action: "approve", payment: heldInv.payment.id, reason: "trying to approve a held payment" });
    assert.equal(pushed.status, 400, "a held payment cannot be approved until the owner releases the hold");
    const holds = await get(h.routes.holds, "/api/core/holds", "owner");
    const hold = holds.holds.find((x: any) => x.payment === heldInv.payment.id);
    assert.ok(hold, "the held payment must appear in the owner's list");
    const noSix = await post(h.routes.holds, "/api/core/holds", "owner", { hold: hold.id, decision: "reject", reason: "Account is not the verified account", key: "journey-hold-key-0", code: "000000" });
    assert.ok(noSix.status === 401 || noSix.status === 429, "a wrong six-number code must not decide a hold");
    const notOwner = await post(h.routes.holds, "/api/core/holds", "amaka", { hold: hold.id, decision: "reject", reason: "Account is not the verified account", key: "journey-hold-key-1", code: h.ownerSix() });
    assert.equal(notOwner.status, 403, "only the owner can decide a hold");
    await ok("reject held", post(h.routes.holds, "/api/core/holds", "owner", { hold: hold.id, decision: "reject", reason: "Account on the invoice is not the verified account", key: "journey-hold-key-2", code: h.ownerSix() }));
    await ok("reject the payment", post(h.routes.payables, PA, "owner", { action: "reject", payment: heldInv.payment.id, reason: "Account on the invoice is not the verified account" }));
  }
  assert.ok(bad2.reasons.includes("account_differs_from_verified_account"));
  const dup = await h.call(h.routes.payables.POST, "POST", PA, "amaka", form({ order: S.order, invoiceNo: "DC-0001", quantity: "200", naira: "1,150,000", accountNo: "9999999999", name: "Delta Cement Ltd" }, doc("invoice DC-0001 again")));
  assert.equal(dup.status, 400, "the same invoice number must not be accepted twice");
  await ok("invoice", h.call(h.routes.payables.POST, "POST", PA, "amaka", form({ order: S.order, invoiceNo: "DC-0002", quantity: "200", naira: "1,150,000", accountNo: "0123456789", name: "Delta Cement Ltd" }, doc("invoice DC-0002"))));
  S.invoice = (await get(h.routes.payables, PA, "amaka")).invoices.find((x: any) => x.invoiceNo === "DC-0002").id;
  await ok("match", post(h.routes.payables, PA, "ibrahim", { action: "match", invoice: S.invoice }));
  const selfRequest = await post(h.routes.payables, PA, "amaka", { action: "request", invoice: S.invoice });
  assert.equal(selfRequest.status, 400, "the person who entered an invoice must not request its payment");
  await ok("request payment", post(h.routes.payables, PA, "second", { action: "request", invoice: S.invoice }));
  const inv = (await get(h.routes.payables, PA, "second")).invoices.find((x: any) => x.invoiceNo === "DC-0002");
  console.log("after request:", inv.state, JSON.stringify(inv.reasons), JSON.stringify(inv.payment));
  S.payment = inv.payment.id;
  const selfApprove = await post(h.routes.payables, PA, "second", { action: "approve", payment: S.payment, reason: "approving what I requested" });
  assert.equal(selfApprove.status, 400, "the requester must not approve their own payment request");
  const early = await post(h.routes.payables, PA, "owner", { action: "approve", payment: S.payment, reason: "Delivery verified, invoice matches" });
  assert.equal(early.status, 400, "a held payment cannot be approved before the owner decides the hold");
  const hl = (await get(h.routes.holds, "/api/core/holds", "owner")).holds.find((x: any) => x.payment === S.payment);
  console.log("good hold:", JSON.stringify(hl));
  const conf = await ok("confirmation evidence", h.call(h.routes.evidence.POST, "POST", EV, "tunde", form({ type: "independent_confirmation", subjectType: "payment", subjectRef: S.payment }, doc("supplier phoned back on the number from the contract"))));
  await ok("accept confirmation", h.call(h.routes.evidence.PUT, "PUT", EV, "ibrahim", { id: conf.id, decision: "accept", note: "Call-back matches the contract number" }));
  await ok("final accept confirmation", h.call(h.routes.evidence.PUT, "PUT", EV, "owner", { id: conf.id, decision: "accept", note: "Second person accepts the checked confirmation" }));
  const rel = await post(h.routes.holds, "/api/core/holds", "owner", { hold: hl.id, decision: "release", reason: "Account verified with bank proof; delivery verified", key: "journey-hold-key-3", code: h.ownerSix(1) });
  console.log("release:", rel.status, JSON.stringify(rel.body));
  await ok("approve", post(h.routes.payables, PA, "owner", { action: "approve", payment: S.payment, reason: "Delivery verified, invoice matches" }));
  const selfInstruct = await post(h.routes.payables, PA, "second", { action: "instruct", payment: S.payment });
  assert.equal(selfInstruct.status, 400, "the requester must not instruct the payment");
  await ok("instruct", post(h.routes.payables, PA, "amaka", { action: "instruct", payment: S.payment }));
  const stateOf = async (who: Who) => (await get(h.routes.payables, PA, who)).invoices.find((x: any) => x.invoiceNo === "DC-0002").payment;
  assert.equal((await stateOf("owner")).state, "INSTRUCTED");
  const noRef = await post(h.routes.payables, PA, "tunde", { action: "bank", payment: S.payment, reference: "NIP-JOURNEY-0001" });
  assert.equal(noRef.status, 403, "a seat that may not instruct payments cannot record a bank reference");
  await ok("bank reference", post(h.routes.payables, PA, "amaka", { action: "bank", payment: S.payment, reference: "NIP-JOURNEY-0001" }));
  assert.equal((await stateOf("owner")).state, "SUBMITTED");
  const noConfirm = await post(h.routes.payables, PA, "amaka", { action: "confirm", payment: S.payment, naira: "1,150,000", accountNo: "0123456789" });
  assert.equal(noConfirm.status, 400, "the person who instructed the payment must not confirm it");
  await ok("confirm", post(h.routes.payables, PA, "ibrahim", { action: "confirm", payment: S.payment, naira: "1,150,000", accountNo: "0123456789" }));
  assert.equal((await stateOf("owner")).state, "CONFIRMED");
  const selfRec = await post(h.routes.payables, PA, "ibrahim", { action: "reconcile", payment: S.payment });
  assert.equal(selfRec.status, 400, "the person who confirmed must not reconcile");
  await ok("reconcile", post(h.routes.payables, PA, "fatima", { action: "reconcile", payment: S.payment }));
  assert.equal((await stateOf("owner")).state, "RECONCILED");
});

test("7. the owner's morning view and the audit trail reflect the journey, and the audit chain is intact", async () => {
  const m = await h.call(h.routes.morning.GET, "GET", "/api/core/morning", "owner");
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal(m.body.outTodayCount, 1, "exactly one payment went out today");
  assert.equal(m.body.outTodayMinor, 115_000_000);
  assert.equal(m.body.approvedNotSentCount, 0);
  const site = await h.call(h.routes.morning.GET, "GET", "/api/core/morning", "tunde");
  assert.equal(site.status, 403, "a site seat must not see the owner's morning view");
  const { coreOwner } = await import("../lib/support.server");
  const { verifyChain, withoutTenant } = await import("../lib/core.server");
  const book = await h.door.readCompany("owner");
  const company = await coreOwner("home", book.name);
  assert.equal(await verifyChain(company.tenant), null, "the audit chain must be whole after the whole journey");
  const { withTenant } = await import("../lib/core.server");
  const actions = await withTenant(company.tenant, async (db) => (await db.query("select action, count(*)::int as n from core.audit_events group by action order by action", [])).rows);
  const seen = new Set(actions.map((a: any) => a.action));
  for (const need of ["requisition.approve", "supplier.verified", "bank_account.verified", "po.approve", "delivery.quantity_verified", "goods.received", "invoice.exception", "payment.held", "hold.reject", "hold.release", "payment.approved", "payment.instructed", "payment.confirmed", "payment.reconciled", "evidence.scan_clean"]) {
    assert.ok(seen.has(need), `the audit trail should record ${need}`);
  }
  void withoutTenant;
});

test("8. refusals: no sign-in, cross-site requests, wrong seats, repeats and out-of-order steps", async () => {
  const anon = await h.call(h.routes.purchasing.GET, "GET", P, null);
  assert.equal(anon.status, 401, "no cookie, no data");
  const forged = await h.call(h.routes.purchasing.POST, "POST", P, "owner", { action: "decide", id: S.req, decision: "reject", reason: "cross-site attempt" }, { "sec-fetch-site": "cross-site", origin: "https://evil.example" });
  assert.ok(forged.status === 403 || forged.status === 400, `a cross-site write must be refused, got ${forged.status}`);
  const junk = await h.call(h.routes.purchasing.GET, "GET", P, null, undefined, { cookie: "mavren-seat=not-a-real-token" });
  assert.equal(junk.status, 401, "a made-up cookie must not sign anyone in");
  // repeats and out-of-order steps on a finished purchase
  const again = await post(h.routes.payables, PA, "owner", { action: "approve", payment: S.payment, reason: "approving again" });
  assert.equal(again.status, 400, "a payment cannot be approved twice");
  const instructAgain = await post(h.routes.payables, PA, "amaka", { action: "instruct", payment: S.payment });
  assert.equal(instructAgain.status, 400, "a payment cannot be instructed twice");
  const receiveAgain = await post(h.routes.orders, OR, "tunde", { action: "receive", delivery: S.delivery, qty: 200 });
  assert.equal(receiveAgain.status, 400, "goods cannot be received twice");
  const decideAgain = await post(h.routes.purchasing, P, "owner", { action: "decide", id: S.req, decision: "reject", reason: "changing my mind later" });
  assert.equal(decideAgain.status, 400, "a decided request cannot be decided again");
  const payAgain = await post(h.routes.payables, PA, "second", { action: "request", invoice: S.invoice });
  assert.equal(payAgain.status, 400, "the same invoice cannot be paid twice");
  // wrong seats
  assert.equal((await post(h.routes.suppliers, SU, "tunde", { action: "propose", name: "Site Person Supplies", registration: "RC 1", tax: "T" })).status, 400, "a site seat cannot add suppliers");
  assert.equal((await post(h.routes.policy, "/api/core/policy", "tunde", { action: "set", naira: "5,000,000" })).status >= 400, true, "a site seat cannot change company policy");
});

test("9. an infected upload is quarantined and can never back anything", async () => {
  const bad = await h.call(h.routes.evidence.POST, "POST", EV, "amaka", form({ type: "bank_confirmation", subjectType: "supplier_bank_account", subjectRef: S.account }, doc(EICAR)));
  assert.equal(bad.status, 400, "an infected upload must be refused");
  assert.match(String(bad.body.error), /blocked|threat|virus/i);
  const { coreOwner } = await import("../lib/support.server");
  const { withTenant } = await import("../lib/core.server");
  const company = await coreOwner("home", (await h.door.readCompany("owner")).name);
  const rows = await withTenant(company.tenant, async (db) => (await db.query("select id, scan_state, state from core.evidence_objects where scan_state = 'infected'", [])).rows);
  assert.equal(rows.length, 1, "the infected file is kept, marked infected");
  const id = String(rows[0].id);
  const review = await h.call(h.routes.evidence.PUT, "PUT", EV, "ibrahim", { id, decision: "accept", note: "trying to accept an infected file" });
  assert.equal(review.status, 400, "an infected file cannot be accepted");
  const open = await h.call(h.routes.evidence.GET, "GET", `${EV}?open=${id}`, "ibrahim");
  assert.ok(open.status >= 400 || !open.body.data, "an infected file must not be opened");
  const rescan = await h.call(h.routes.evidence.PUT, "PUT", EV, "ibrahim", { action: "rescan", id });
  assert.ok(!(rescan.status === 200 && rescan.body.scan === "clean"), "a re-scan must never turn an infected file clean");
  const after = await withTenant(company.tenant, async (db) => (await db.query("select scan_state from core.evidence_objects where id = $1::uuid", [id])).rows[0]);
  assert.equal(after.scan_state, "infected");
});

test("10. when the scanner is down, the file is held as unscanned and cannot be accepted", async () => {
  const live = process.env.OASWARD_SCAN_URL;
  process.env.OASWARD_SCAN_URL = "http://127.0.0.1:9";
  try {
    const up = await h.call(h.routes.evidence.POST, "POST", EV, "amaka", form({ type: "bank_confirmation", subjectType: "supplier_bank_account", subjectRef: S.account }, doc("a perfectly ordinary file")));
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.notEqual(up.body.scan, "clean", "with no scanner answering, nothing may be called clean");
    const review = await h.call(h.routes.evidence.PUT, "PUT", EV, "ibrahim", { id: up.body.id, decision: "accept", note: "scanner is down, accepting anyway" });
    assert.equal(review.status, 400, "an unscanned file cannot be accepted");
    process.env.OASWARD_SCAN_URL = live;
    const again = await h.call(h.routes.evidence.PUT, "PUT", EV, "ibrahim", { action: "rescan", id: up.body.id });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.scan, "clean", "once the scanner is back, a re-scan clears an ordinary file");
  } finally { process.env.OASWARD_SCAN_URL = live; }
});

test("11. mismatch resolution refuses what it should; the owner can download the company's records", async () => {
  const notMismatch = await post(h.routes.payables, PA, "owner", { action: "resolve", payment: S.payment, outcome: "statement_misread", note: "The statement was misread by the clerk at the bank." });
  assert.equal(notMismatch.status, 400, "only a payment in mismatch can be resolved");
  const wrongSeat = await post(h.routes.payables, PA, "amaka", { action: "resolve", payment: S.payment, outcome: "statement_misread", note: "The statement was misread by the clerk at the bank." });
  assert.equal(wrongSeat.status, 400, "only the owner can resolve a mismatch");
  const noOutcome = await post(h.routes.payables, PA, "owner", { action: "resolve", payment: S.payment, outcome: "made_up", note: "The statement was misread by the clerk at the bank." });
  assert.equal(noOutcome.status, 400);

  const stranger = await h.call(h.routes.export.GET, "GET", "/api/core/export", null);
  assert.equal(stranger.status, 401);
  const site = await h.call(h.routes.export.GET, "GET", "/api/core/export", "tunde");
  assert.equal(site.status, 403, "only the owner can download the records");
  const mine = await h.call(h.routes.export.GET, "GET", "/api/core/export", "owner");
  assert.equal(mine.status, 200, JSON.stringify(mine.body).slice(0, 300));
  const t = mine.body.tables;
  assert.ok(t.payments.length >= 2 && t.invoices.length >= 2 && t.audit_events.length > 20 && t.evidence.length >= 3, "the export holds the journey's records");
  const text = JSON.stringify(mine.body);
  assert.ok(!text.includes("0123456789") && !text.includes("9999999999"), "bank account numbers must not appear in the export");
  assert.ok(!text.includes("sealed:"), "stored file locations must not appear in the export");
});
