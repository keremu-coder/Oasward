import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-live-")));
process.env.MAVREN_SESSION_SECRET = "s".repeat(40);
process.env.MAVREN_LIVE = "1";

test("a live deploy opens to an empty book for the company, not the practice story", async () => {
  const { doorState, readLedger } = await import("./door.server");
  const state = await doorState();
  assert.equal(state.live, true);
  assert.equal(state.company.name, "Your company");
  assert.equal(state.company.ownBills, 0);
  const ledger = await readLedger();
  assert.deepEqual(ledger.proofs, {});
  assert.deepEqual(ledger.reports, []);
  assert.deepEqual(ledger.audit, []);
});

test("a fresh server judges a decision against the company's own bills, not an empty list", async () => {
  const { writeCompany, readCompany, emptyCompany } = await import("./door.server");
  const { listedPayments, listedVendors, statusOf, initialLedger, useCompanyBooks } = await import("./ledger");
  const book = emptyCompany();
  book.name = "Okafor Construction";
  book.vendors = [
    { id: "co-1", name: "Eze Concrete Supplies", cac: "Not on file", tin: "12345678-0001", tinValid: true, incorporated: "Not on file", firstPaid: "2026-11-14", shelf: false, bank: "GTBank", accountName: "Eze Concrete Supplies", accountNumber: "0123456789", directors: "Not on file", historicalPaid: 0 },
  ];
  book.payments = [
    { id: "bill-1", vendorId: "co-1", amount: 4_200_000, purpose: "Cement, 600 bags", requestedBy: "Site engineer", site: "Yard", po: "PO-2207", poAmount: 4_200_000, invoice: "INV-1001", needsField: true, splitGroup: null, date: "2026-11-14" },
  ];
  await writeCompany(book);

  // A new server instance starts with nothing loaded.
  useCompanyBooks([], []);
  assert.equal(listedPayments().length, 0);

  const read = await readCompany();
  assert.equal(read.name, "Okafor Construction");
  assert.equal(listedPayments().length, 1, "reading the company loads its bills into the rules");
  assert.equal(listedVendors().length, 1);
  assert.equal(statusOf(listedPayments()[0], initialLedger()), "needs-proof");
});

test("there is no sample to restore in a live book", async () => {
  const { PUT } = await import("../app/api/ledger/route");
  const { seal } = await import("./door.server");
  const token = seal("owner");
  const response = await PUT(new Request("http://localhost/api/ledger", { method: "PUT", headers: { cookie: `mavren-seat=${token}` } }));
  assert.equal(response.status, 403);
});
