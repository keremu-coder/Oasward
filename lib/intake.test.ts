import assert from "node:assert/strict";
import { test } from "node:test";
import { addBill, tinLooksRight, type BillInput } from "./intake";
import { flagsFor, initialLedger, listedPayments, statusOf, useCompanyBooks, useLive, vendorSignals, type Payment, type Vendor } from "./ledger";

const empty = (): { vendors: Vendor[]; payments: Payment[] } => ({ vendors: [], payments: [] });

const full: BillInput = {
  vendorName: "Eze Concrete Supplies",
  bank: "GTBank",
  accountName: "Eze Concrete Supplies Ltd",
  accountNumber: "0123456789",
  tin: "12345678-0001",
  cac: "RC 1234567",
  po: "PO-2207",
  poAmount: 4_200_000,
  amount: 4_200_000,
  purpose: "Cement, 600 bags",
  requestedBy: "Site engineer",
  invoice: "INV-1001",
  site: "Yard",
};

function ok(result: ReturnType<typeof addBill>) {
  if ("error" in result) throw new Error(result.error);
  return result.ok;
}

test("a full bill makes a vendor with the real details and a payment tied to it", () => {
  const book = ok(addBill(empty(), full, "aa11", true, "2026-11-14"));
  assert.equal(book.vendors.length, 1);
  const vendor = book.vendors[0];
  assert.equal(vendor.accountNumber, "0123456789");
  assert.equal(vendor.bank, "GTBank");
  assert.equal(vendor.tin, "12345678-0001");
  assert.equal(vendor.tinValid, true);
  assert.equal(book.payments[0].vendorId, vendor.id);
  assert.equal(book.payments[0].po, "PO-2207");
  assert.equal(book.payments[0].poAmount, 4_200_000);
});

test("live, a bill with no bank details is refused, not filed with blanks", () => {
  const noBank = addBill(empty(), { ...full, bank: "" }, "x", true, "d");
  assert.ok("error" in noBank && /bank/i.test(noBank.error));
  assert.ok("error" in addBill(empty(), { ...full, accountNumber: "" }, "x", true, "d"));
  assert.ok("error" in addBill(empty(), { ...full, accountName: "" }, "x", true, "d"));
});

test("an account number that is not 10 digits is refused, live or not", () => {
  for (const live of [true, false]) {
    const result = addBill(empty(), { ...full, accountNumber: "12345" }, "x", live, "d");
    assert.ok("error" in result && /10 digits/.test(result.error));
  }
});

test("a purchase order with no amount is refused", () => {
  const result = addBill(empty(), { ...full, poAmount: undefined }, "x", true, "d");
  assert.ok("error" in result && /purchase order/i.test(result.error));
});

test("not live, the old short form still works and nothing new is required", () => {
  const book = ok(addBill(empty(), { vendorName: "Delta Haulage", amount: 1_000_000, purpose: "Haulage of pipes", requestedBy: "Yard head", invoice: "DH-1" }, "bb22", false, "2026-11-14"));
  assert.equal(book.vendors[0].bank, "Not on file");
  assert.equal(book.vendors[0].accountNumber, "cobb22");
  assert.equal(book.vendors[0].tinValid, false);
  assert.equal(book.payments[0].po, null);
});

test("the same vendor billing again is one vendor, not two that share an account", () => {
  let book = ok(addBill(empty(), full, "aa11", true, "2026-11-14"));
  book = ok(addBill(book, { ...full, invoice: "INV-1002", purpose: "Cement, 300 bags", amount: 2_100_000, poAmount: 2_100_000 }, "aa12", true, "2026-11-15"));
  assert.equal(book.vendors.length, 1);
  assert.equal(book.payments.length, 2);
  assert.equal(book.payments[0].vendorId, book.payments[1].vendorId);
  useLive(true);
  try {
    useCompanyBooks(book.vendors, book.payments);
    assert.equal(vendorSignals(book.vendors[0], initialLedger()).band, "cleared");
  } finally {
    useCompanyBooks([], []);
    useLive(false);
  }
});

test("a second company paying into the same account is its own vendor, and the shared-account rule freezes it", () => {
  let book = ok(addBill(empty(), full, "aa11", true, "2026-11-14"));
  book = ok(addBill(book, { ...full, vendorName: "Eze Building Materials", accountName: "Eze Building Materials", invoice: "INV-2001" }, "cc33", true, "2026-11-15"));
  assert.equal(book.vendors.length, 2);
  useLive(true);
  try {
    useCompanyBooks(book.vendors, book.payments);
    const signals = vendorSignals(book.vendors[1], initialLedger());
    assert.equal(signals.band, "blocked");
    assert.match(signals.lines.join(" "), /same GTBank account/);
  } finally {
    useCompanyBooks([], []);
    useLive(false);
  }
});

test("a complete real bill is not red on arrival, and waits only for a count", () => {
  const book = ok(addBill(empty(), full, "aa11", true, "2026-11-14"));
  useLive(true);
  try {
    useCompanyBooks(book.vendors, book.payments);
    const ledger = initialLedger();
    const bill = listedPayments()[0];
    assert.deepEqual(flagsFor(bill, ledger).map((flag) => flag.code), ["field"]);
    assert.equal(statusOf(bill, ledger), "needs-proof");
  } finally {
    useCompanyBooks([], []);
    useLive(false);
  }
});

test("a bill with no tax number or no purchase order is red, which is the rule working", () => {
  const book = ok(addBill(empty(), { ...full, tin: "", po: "", poAmount: undefined }, "dd44", true, "2026-11-14"));
  useLive(true);
  try {
    useCompanyBooks(book.vendors, book.payments);
    const codes = flagsFor(listedPayments()[0], initialLedger()).map((flag) => flag.code);
    assert.ok(codes.includes("vendor") && codes.includes("po"));
  } finally {
    useCompanyBooks([], []);
    useLive(false);
  }
});

test("a purchase order the invoice does not match is red", () => {
  const book = ok(addBill(empty(), { ...full, amount: 5_000_000 }, "ee55", true, "2026-11-14"));
  useLive(true);
  try {
    useCompanyBooks(book.vendors, book.payments);
    assert.ok(flagsFor(listedPayments()[0], initialLedger()).some((flag) => flag.code === "drift"));
  } finally {
    useCompanyBooks([], []);
    useLive(false);
  }
});

test("the tax number check is the shape and only the shape", () => {
  assert.equal(tinLooksRight("12345678-0001"), true);
  assert.equal(tinLooksRight("1234567890"), true);
  assert.equal(tinLooksRight("1234"), false);
  assert.equal(tinLooksRight("ABCD1234"), false);
  assert.equal(tinLooksRight("123456789012345678"), false);
});

test("the book that came in is not changed", () => {
  const before = empty();
  addBill(before, full, "aa11", true, "2026-11-14");
  assert.equal(before.vendors.length, 0);
  assert.equal(before.payments.length, 0);
});
