import assert from "node:assert/strict";
import { test } from "node:test";
import {
  initialLedger,
  isLive,
  listedPayments,
  listedVendors,
  onThisStep,
  statusOf,
  useCompanyBooks,
  useLive,
  type Payment,
  type Vendor,
} from "./ledger";

const vendor: Vendor = {
  id: "co-1",
  name: "Eze Concrete Supplies",
  cac: "Not on file",
  tin: "12345678-0001",
  tinValid: true,
  incorporated: "Not on file",
  firstPaid: "2026-11-14",
  shelf: false,
  bank: "GTBank",
  accountName: "Eze Concrete Supplies",
  accountNumber: "0123456789",
  directors: "Not on file",
  historicalPaid: 0,
};

const bill: Payment = {
  id: "bill-1",
  vendorId: "co-1",
  amount: 4_200_000,
  purpose: "Cement, 600 bags",
  requestedBy: "Site engineer",
  site: "Yard",
  po: "PO-2207",
  poAmount: 4_200_000,
  invoice: "INV-1001",
  needsField: true,
  splitGroup: null,
  date: "2026-11-14",
};

test("off, the practice book is there and nothing changes", () => {
  useLive(false);
  useCompanyBooks([], []);
  assert.equal(isLive(), false);
  assert.ok(listedVendors().length > 5);
  assert.ok(listedPayments().length > 5);
  const ledger = initialLedger();
  assert.ok(Object.keys(ledger.proofs).length > 0);
  assert.ok(ledger.reports.length > 0);
  assert.ok(ledger.audit.length > 0);
});

test("live, the book holds only the company's own vendors and bills and starts with nothing invented", () => {
  useLive(true);
  try {
    useCompanyBooks([], []);
    assert.equal(listedVendors().length, 0);
    assert.equal(listedPayments().length, 0);
    const ledger = initialLedger();
    assert.deepEqual(ledger.proofs, {});
    assert.deepEqual(ledger.reports, []);
    assert.deepEqual(ledger.audit, []);
    assert.deepEqual(ledger.released, {});
    useCompanyBooks([vendor], [bill]);
    assert.deepEqual(listedVendors().map((v) => v.id), ["co-1"]);
    assert.deepEqual(listedPayments().map((p) => p.id), ["bill-1"]);
  } finally {
    useCompanyBooks([], []);
    useLive(false);
  }
});

test("live, a bill from any industry reaches the owner's list, and it still needs a count before money", () => {
  useLive(true);
  try {
    useCompanyBooks([vendor], [bill]);
    for (const industry of ["oil", "construction", "manufacturing", "healthcare"]) {
      const ledger = { ...initialLedger(), industry };
      assert.equal(onThisStep(bill, ledger), true, `${industry}: the bill is on the list`);
      assert.equal(statusOf(bill, ledger), "needs-proof", `${industry}: no count, so it is not ready to pay`);
    }
  } finally {
    useCompanyBooks([], []);
    useLive(false);
  }
});

test("off, a non-oil industry still hides the practice bills as before", () => {
  useLive(false);
  const ledger = { ...initialLedger(), industry: "construction" };
  assert.equal(onThisStep(listedPayments()[0], ledger), false);
});
