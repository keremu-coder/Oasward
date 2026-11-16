import assert from "node:assert/strict";
import { test } from "node:test";
import { priceCreep } from "./world";
import {
  bindCompany,
  flagsFor,
  initialLedger,
  liveFlags,
  releaseBlock,
  supplierChecks,
  useCompanyBooks,
  authorChange,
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
      measured: {
        c: [
          { by: "Sani Bello", qty: 10, at: "2026-11-14T08:00" },
          { by: "Bola Ade", qty: 10, at: "2026-11-14T09:00" },
        ],
      },
      billAt: { c: "2026-11-13T08:00" },
      proofs: { c: { at: "2026-11-15", by: "Bola Ade", qty: 10 } },
      witness: { c: "WR-1000" },
      tickets: { c: { id: "WB-100", by: "Bola Ade" } },
      registry: { "co-1": { rc: "RC100200", at: "2026-11-15" } },
      ways: { app: "shut", branch: "shut", card: "shut", cheque: "shut" },
    };
    const confirmed: Vendor = {
      ...vendor,
      ng: { state: "active", rc: "RC100200", tin: "12345678-0001", opened: "2010-01-01", note: "The public search returned this name." },
    };
    bindCompany({
      name: "Harbour and Sons",
      live: true,
      vendors: [confirmed],
      payments: [bill("a", "2026-11-01"), bill("b", "2026-11-08"), bare],
      seats: { chinedu: "Tari John", ibrahim: "Sani Bello", fatima: "Bola Ade" },
    });
    assert.deepEqual(liveFlags(bare, closedLedger).map((flag) => flag.code), ["arrival"]);
    assert.equal(releaseBlock(bare, { ...closedLedger, role: "chairman" }), null);
    assert.match(releaseBlock(bare, { ...closedLedger, role: "finance" }) ?? "", /Hard stop/);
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
    assert.deepEqual(shared.map((flag) => flag.code), ["arrival"]);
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
      vendors: [confirmed],
      payments: [bill("a", "2026-11-01"), bill("b", "2026-11-08"), { ...bare, site: "Obajana" }],
      seats: { chinedu: "Tari John", ibrahim: "Sani Bello", fatima: "Bola Ade" },
    });
    const named = liveFlags({ ...bare, site: "Obajana" }, {
      ...closedLedger,
      plants: [{ id: "plt-0123456789", name: "Obajana", account: "0123456789" }],
      ceilings: [{ goods: "diesel", unitNaira: 20_000 }],
      bankLines: [{ id: "bnk-1", seq: 0, date: "2026-11-15", amount: 1, direction: "in", account: "0123456789", narration: "", reference: "" }],
    });
    assert.deepEqual(named.map((flag) => flag.code), ["arrival"]);
    const paced = liveFlags(bare, { ...closedLedger, pace: true });
    assert.equal(paced.find((flag) => flag.code === "arrival")?.severity, "note");
    assert.equal(releaseBlock(bare, { ...closedLedger, pace: true, role: "finance" }), null);
    const redPace = liveFlags(bare, { ...closedLedger, pace: true, vendorOk: {} });
    assert.equal(redPace.find((flag) => flag.code === "signed")?.severity, "hard");
    assert.match(releaseBlock(bare, { ...closedLedger, pace: true, vendorOk: {}, role: "finance" }) ?? "", /Hard stop/);
  } finally {
    useCompanyBooks([], [], false);
  }
});

test("only the owner turns pace on, and a way left open is not a freeze", () => {
  const prev = { ...initialLedger(), role: "chairman" as const };
  const on = authorChange(prev, { ...prev, pace: true }, "chairman", "2026-11-16");
  assert.equal("ok" in on && on.ok.pace, true);
  assert.match("ok" in on ? on.ok.audit[0].text : "", /Pace is on/);
  const blocked = authorChange({ ...("ok" in on ? on.ok : prev), role: "finance" }, { ...("ok" in on ? on.ok : prev), role: "finance", pace: false }, "finance", "2026-11-16");
  assert.equal("error" in blocked, true);
});

test("a count that copies the invoice is caught, and the first fast match is not a story", () => {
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
  const bill = (id: string): Payment => ({
    id,
    vendorId: vendor.id,
    amount: 100_000,
    purpose: "Diesel for the pump house",
    requestedBy: "Tari John",
    site: "Yard",
    po: "PO-9",
    poAmount: 100_000,
    invoice: id,
    needsField: true,
    splitGroup: null,
    date: "2026-11-15",
    qty: 10,
  });
  const hands = (id: string) => ({
    [id]: [
      { by: "Sani Bello", qty: 10, at: "2026-11-15T10:01" },
      { by: "Bola Ade", qty: 10, at: "2026-11-15T10:02" },
    ],
  });
  try {
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [vendor], payments: [bill("one")], seats: { chinedu: "Tari John", ibrahim: "Sani Bello", fatima: "Bola Ade" } });
    const once: Ledger = {
      ...initialLedger(),
      counts: { one: ["Sani Bello", "Bola Ade"] },
      measured: hands("one"),
      billAt: { one: "2026-11-15T10:00" },
      proofs: { one: { at: "2026-11-15", by: "Bola Ade", qty: 10 } },
    };
    assert.equal(liveFlags(bill("one"), once).some((flag) => flag.title.includes("typed together")), false);
    const wrong: Ledger = { ...once, measured: { one: [{ by: "Sani Bello", qty: 8, at: "2026-11-15T10:01" }, { by: "Bola Ade", qty: 10, at: "2026-11-15T10:02" }] } };
    assert.ok(liveFlags(bill("one"), wrong).some((flag) => flag.title.includes("different number")));
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [vendor], payments: [bill("one"), bill("two")], seats: { chinedu: "Tari John", ibrahim: "Sani Bello", fatima: "Bola Ade" } });
    const twice: Ledger = {
      ...once,
      counts: { one: ["Sani Bello", "Bola Ade"], two: ["Sani Bello", "Bola Ade"] },
      measured: { ...hands("one"), ...hands("two") },
      billAt: { one: "2026-11-15T10:00", two: "2026-11-15T10:00" },
      proofs: { one: { at: "2026-11-15", by: "Bola Ade", qty: 10 }, two: { at: "2026-11-15", by: "Bola Ade", qty: 10 } },
    };
    assert.ok(liveFlags(bill("two"), twice).some((flag) => flag.title.includes("typed together")));
    const later: Ledger = {
      ...twice,
      measured: {
        ...hands("one"),
        two: [
          { by: "Sani Bello", qty: 10, at: "2026-11-15T14:00" },
          { by: "Bola Ade", qty: 10, at: "2026-11-15T15:00" },
        ],
      },
    };
    assert.equal(liveFlags(bill("two"), later).some((flag) => flag.title.includes("typed together")), false);
  } finally {
    useCompanyBooks([], [], false);
  }
});

test("a typed director, year, or off switch does not pass on a live book", () => {
  const vendor: Vendor = {
    id: "co-1",
    name: "Prime Supplies Ltd",
    cac: "RC 100",
    tin: "12345678-0001",
    tinValid: true,
    incorporated: "2009-04-18",
    firstPaid: "2011-08-02",
    shelf: false,
    bank: "GTBank",
    accountName: "Prime Supplies Ltd",
    accountNumber: "0123456789",
    directors: "Ada Okon",
    historicalPaid: 1,
  };
  const bill: Payment = {
    id: "off",
    vendorId: vendor.id,
    amount: 100_000,
    purpose: "Diesel for the pump house",
    requestedBy: "Junior Staff",
    site: "Yard",
    po: "PO-9",
    poAmount: 100_000,
    invoice: "off",
    needsField: false,
    splitGroup: null,
    date: "2026-11-15",
    qty: 10,
  };
  const ledger: Ledger = { ...initialLedger(), kin: {}, released: {}, rejected: {}, proofs: {}, counts: {} };
  try {
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [vendor], payments: [bill], seats: { ibrahim: "Sani Bello", fatima: "Bola Ade" } });
    const checks = supplierChecks(vendor, ledger);
    const staff = checks.checks.find((check) => check.name === "Not tied to staff");
    const shelf = checks.checks.find((check) => check.name === "Not a shelf company");
    assert.equal(staff?.state, "open");
    assert.equal(staff?.passed, false);
    assert.equal(shelf?.state, "open");
    assert.equal(shelf?.passed, false);
    assert.ok(liveFlags(bill, ledger).some((flag) => flag.code === "arrival"));
    const returned: Vendor = {
      ...vendor,
      incorporated: "2010-01-01",
      ng: { state: "active", rc: "RC100200", tin: "12345678-0001", opened: "2010-01-01", note: "The public search returned this name." },
    };
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [returned], payments: [bill], seats: {} });
    const aged = supplierChecks(returned, ledger);
    assert.equal(aged.checks.find((check) => check.name === "Not a shelf company")?.state, "pass");
    assert.equal(aged.checks.find((check) => check.name === "Not tied to staff")?.state, "open");
    const young: Vendor = { ...returned, firstPaid: "2010-01-10", ng: { ...returned.ng!, opened: "2010-01-01" } };
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [young], payments: [{ ...bill, date: "2010-01-10" }], seats: {} });
    assert.equal(supplierChecks(young, ledger).checks.find((check) => check.name === "Not a shelf company")?.state, "fail");
  } finally {
    useCompanyBooks([], [], false);
  }
});
