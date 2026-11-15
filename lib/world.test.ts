import assert from "node:assert/strict";
import { test } from "node:test";
import { bindCompany, flagsFor, initialLedger, provenPrice, supplierChecks, useCompanyBooks, vendorSignals, type Payment, type Vendor } from "./ledger";
import { legalKey, readRegister, unitLeak } from "./world";

test("the global register confirms one active name and does not accuse a similar one", () => {
  const apple = readRegister("Apple Inc.", [
    { legalName: "Apple Inc.", lei: "HWUPKR0MPOU8FGXBT394", country: "US", registration: "ISSUED", entity: "ACTIVE" },
    { legalName: "Apple Sales International", lei: "OTHER", country: "IE", registration: "ISSUED", entity: "ACTIVE" },
  ]);
  assert.equal(apple.state, "active");
  assert.match(apple.note, /not that this invoice/);
  const two = readRegister("Apple Inc.", [
    { legalName: "Apple Inc.", lei: "A", country: "US", registration: "ISSUED", entity: "ACTIVE" },
    { legalName: "Apple Inc.", lei: "B", country: "NG", registration: "ISSUED", entity: "ACTIVE" },
  ]);
  assert.equal(two.state, "different");
  const near = readRegister("Harbour and Sons Ltd", [
    { legalName: "Harbour Sons Trading", lei: "C", country: "NG", registration: "ISSUED", entity: "ACTIVE" },
  ]);
  assert.equal(near.state, "different");
  assert.match(near.note, /not this company/);
  assert.equal(readRegister("No Such Yard Ltd", []).state, "absent");
  assert.equal(legalKey("Newco Technical Ltd"), legalKey("Newco Technical Limited"));
});

test("a unit price is a leak only above two earlier quantities", () => {
  assert.equal(unitLeak(100, [40]), null);
  assert.equal(unitLeak(70, [40, 50]), null);
  assert.deepEqual(unitLeak(101, [40, 50]), { last: 50, now: 101 });
});

test("a live bill with no quantity and no tax number is not called a price or tax leak", () => {
  const vendor: Vendor = {
    id: "co-1",
    name: "Harbour and Sons Ltd",
    cac: "Not on file",
    tin: "Not on file",
    tinValid: false,
    incorporated: "Not on file",
    firstPaid: "2026-11-15",
    shelf: false,
    bank: "Not on file",
    accountName: "Harbour and Sons Limited",
    accountNumber: "100",
    directors: "Ada Okon",
    historicalPaid: 0,
  };
  const bill = (id: string, amount: number, qty?: number, date = "2026-11-15"): Payment => ({
    id,
    vendorId: vendor.id,
    amount,
    purpose: "Diesel for the yard pump",
    requestedBy: "A junior",
    site: "Yard",
    po: "PO-1",
    poAmount: amount,
    invoice: id,
    needsField: false,
    splitGroup: null,
    date,
    ...(qty ? { qty } : {}),
  });
  const ledger = { ...initialLedger(), kin: {}, released: {}, rejected: {}, proofs: {} };
  try {
    bindCompany({ live: true, vendors: [vendor], payments: [bill("a", 2_000_000)], seats: { chinedu: "Tari John", amaka: "Ngozi Ade" } });
    const signals = vendorSignals(vendor, ledger);
    assert.equal(signals.band, "cleared");
    assert.equal(signals.lines.some((line) => /tax|TIN/i.test(line)), false);
    assert.equal(provenPrice(bill("a", 2_000_000), ledger), null);
    assert.equal(flagsFor(bill("a", 2_000_000), ledger).some((flag) => flag.code === "price"), false);
    const checks = supplierChecks(vendor, ledger);
    assert.equal(checks.checks.find((check) => check.name.startsWith("TIN"))?.state, "open");
    assert.equal(checks.checks.find((check) => check.name.startsWith("Global"))?.state, "open");
    assert.equal(vendorSignals({ ...vendor, directors: "Owned by Tari Johnson" }, ledger).band, "cleared");
    assert.equal(vendorSignals({ ...vendor, directors: "Owned by Tari John" }, ledger).band, "blocked");
    const priors = [bill("p1", 100_000, 10, "2026-11-01"), bill("p2", 120_000, 10, "2026-11-08"), bill("p3", 400_000, 10)];
    bindCompany({ live: true, vendors: [vendor], payments: priors, seats: { chinedu: "Tari John" } });
    const leak = provenPrice(priors[2], ledger);
    assert.equal(leak?.last, 12_000);
    assert.equal(leak?.now, 40_000);
    const modest = bill("p4", 200_000, 10);
    bindCompany({ live: true, vendors: [vendor], payments: [priors[0], priors[1], modest], seats: {} });
    assert.equal(provenPrice(modest, ledger), null);
  } finally {
    useCompanyBooks([], [], false);
  }
});
