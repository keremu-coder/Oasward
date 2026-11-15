import assert from "node:assert/strict";
import { test } from "node:test";
import { priceCreep } from "./world";
import {
  bindCompany,
  flagsFor,
  initialLedger,
  liveFlags,
  releaseBlock,
  useCompanyBooks,
  type Ledger,
  type Payment,
  type Vendor,
} from "./ledger";

test("three price rises of half again are a leak, and two are not", () => {
  assert.equal(priceCreep([10, 11, 12]), null);
  assert.deepEqual(priceCreep([10, 12, 16])?.from, 10);
  assert.equal(priceCreep([10, 12]) , null);
});

test("a live bill is shut on every open hole, and it opens when each fact is filled", () => {
  const vendor: Vendor = {
    id: "co-1",
    name: "Prime Supplies Ltd",
    cac: "RC 100",
    tin: "12345678-0001",
    tinValid: false,
    incorporated: "2010",
    firstPaid: "2026-11-01",
    shelf: false,
    bank: "GTBank",
    accountName: "Prime Supplies Ltd",
    accountNumber: "0123456789",
    directors: "Ada Okon",
    historicalPaid: 1,
  };
  const bill = (id: string, date: string): Payment => ({
    id,
    vendorId: vendor.id,
    amount: 100_000,
    purpose: "Diesel for the pump house",
    requestedBy: "Junior Staff",
    site: id === "b" ? "Other yard" : "Yard",
    po: "PO-9",
    poAmount: 100_000,
    invoice: id,
    needsField: true,
    splitGroup: null,
    date,
    qty: 10,
  });
  const bare = bill("c", "2026-11-15");
  const open: Ledger = { ...initialLedger(), kin: {}, released: {}, rejected: {}, proofs: {}, counts: {} };
  try {
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [vendor], payments: [bill("a", "2026-11-01"), bill("b", "2026-11-08"), bare], seats: { chinedu: "Tari John", ibrahim: "Sani Bello", fatima: "Bola Ade" } });
    const codes = new Set(liveFlags(bare, open).map((flag) => flag.code));
    for (const code of ["outside", "signed", "books", "two-count", "registry", "yard"]) assert.equal(codes.has(code), true);
    assert.equal(codes.has("baseline"), false);
    const blank: Payment = { ...bare, id: "blank", qty: undefined, purpose: "Something unnamed for the yard" };
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [vendor], payments: [blank], seats: { ibrahim: "Sani Bello", fatima: "Bola Ade" } });
    const blankCodes = liveFlags(blank, open).map((flag) => flag.code);
    assert.ok(blankCodes.includes("qty"));
    assert.ok(blankCodes.includes("goods-name"));
    const own: Vendor = { ...vendor, name: "Harbour and Sons Ltd" };
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [own], payments: [bare], seats: {} });
    assert.ok(liveFlags(bare, { ...open, relatedSet: true }).some((flag) => flag.title.includes("own companies")));
    const closedLedger: Ledger = {
      ...open,
      bankList: { week: "2026-11-15", count: 3, total: 1_000_000 },
      relatedSet: true,
      related: [],
      vendorOk: { "co-1": { family: true, papers: true, invoice: true, account: true } },
      counts: { c: ["Sani Bello", "Bola Ade"] },
      proofs: { c: { at: "2026-11-15", by: "Bola Ade" } },
      witness: { c: "WR-1000" },
      tickets: { c: { id: "WB-100", by: "Bola Ade" } },
      registry: { "co-1": { rc: "RC100200", at: "2026-11-15" } },
    };
    bindCompany({
      name: "Harbour and Sons",
      live: true,
      vendors: [vendor],
      payments: [bill("a", "2026-11-01"), bill("b", "2026-11-08"), bare],
      seats: { chinedu: "Tari John", ibrahim: "Sani Bello", fatima: "Bola Ade" },
    });
    assert.equal(liveFlags(bare, closedLedger).length, 0);
    assert.equal(releaseBlock(bare, { ...closedLedger, role: "chairman" }), null);
    const red = { ...closedLedger, vendorOk: {}, role: "chairman" as const };
    assert.match(releaseBlock(bare, { ...red, witness: {} }) ?? "", /note that names this bill/);
    assert.equal(releaseBlock(bare, red), null);
    const shared = liveFlags(bare, closedLedger);
    bindCompany({
      name: "Harbour and Sons",
      live: true,
      vendors: [vendor],
      payments: [bare],
      seats: { chinedu: "Sani Bello", ibrahim: "Sani Bello" },
    });
    const asked: Payment = { ...bare, requestedBy: "Sani Bello" };
    assert.ok(flagsFor(asked, closedLedger).some((flag) => flag.code === "shared" || flag.code === "first"));
    assert.equal(shared.length, 0);
    const group = liveFlags(bare, {
      ...closedLedger,
      watch: true,
      plants: [{ id: "plt-0123456789", name: "Obajana", account: "0123456789" }],
      ceilings: [{ goods: "diesel", unitNaira: 1000 }],
    });
    assert.ok(group.some((flag) => flag.code === "plant"));
    assert.ok(group.some((flag) => flag.code === "market"));
    assert.ok(group.some((flag) => flag.code === "dark"));
    bindCompany({
      name: "Harbour and Sons",
      live: true,
      vendors: [vendor],
      payments: [bill("a", "2026-11-01"), bill("b", "2026-11-08"), { ...bare, site: "Obajana" }],
      seats: { chinedu: "Tari John", ibrahim: "Sani Bello", fatima: "Bola Ade" },
    });
    const named = liveFlags({ ...bare, site: "Obajana" }, {
      ...closedLedger,
      plants: [{ id: "plt-0123456789", name: "Obajana", account: "0123456789" }],
      ceilings: [{ goods: "diesel", unitNaira: 20_000 }],
      bankLines: [{ id: "bnk-1", seq: 0, date: "2026-11-15", amount: 1, direction: "in", account: "0123456789", narration: "", reference: "" }],
    });
    assert.equal(named.length, 0);
  } finally {
    useCompanyBooks([], [], false);
  }
});
