import assert from "node:assert/strict";
import { test } from "node:test";
import { bindCompany, companyLedger, initialLedger, isCounter, isLiveBook, isOfficer, ledgerForCompany, listedPayments, loadLedger, PRACTICE_NAME, useCompanyBooks } from "./ledger";

test("a company that has started does not keep the practice bills or the practice officers", () => {
  const practice = listedPayments().length;
  assert.ok(practice > 0);
  try {
    bindCompany({
      live: true,
      vendors: [],
      payments: [],
      seats: { amaka: "Ngozi Ade", chinedu: "Tari John", ibrahim: "Sani Bello" },
    });
    assert.equal(isLiveBook(), true);
    assert.equal(listedPayments().length, 0);
    assert.equal(isOfficer("Chinedu Okoro"), false);
    assert.equal(isOfficer("Ngozi Ade"), true);
    assert.equal(isOfficer("Tari John"), true);
    assert.equal(isCounter("Ibrahim Musa"), false);
    assert.equal(isCounter("Sani Bello"), true);
    const book = companyLedger("Harbour and Sons", 50_000_000, "trade");
    assert.equal(book.released && Object.keys(book.released).length, 0);
    assert.match(book.audit[0].text, /practice bills are not this company/);
    assert.equal(/Creekline|Bonny Reach/.test(book.audit.map((line) => line.text).join(" ")), false);
  } finally {
    useCompanyBooks([], [], false);
    assert.equal(isLiveBook(), false);
    assert.equal(isOfficer("Chinedu Okoro"), true);
    assert.ok(listedPayments().length > 0);
  }
});

test("a real company is never filled with the practice book when its record will not open", () => {
  assert.throws(() => ledgerForCompany({ name: "Harbour and Sons", live: true }, null), /Nothing was replaced/);
  assert.throws(() => ledgerForCompany({ name: "Harbour and Sons", live: false }, undefined), /Nothing was replaced/);
  assert.throws(() => ledgerForCompany({ live: true }, {}), /Nothing was replaced/);
  const practice = ledgerForCompany({ name: PRACTICE_NAME, live: false }, null);
  assert.ok(Object.keys(practice.proofs).length > 0, "an empty install still opens the practice book");
  const saved = ledgerForCompany({ name: "Harbour and Sons", live: true }, companyLedger("Harbour and Sons", 50_000_000, "trade"));
  assert.equal(/Bonny Reach|Creekline/.test(saved.audit.map((line) => line.text).join(" ")), false);
  const partial = loadLedger(JSON.stringify({ role: "chairman", released: {}, kin: {}, line: 50_000_000 }));
  assert.equal(Object.keys(partial.proofs).length, 0, "a saved book does not inherit practice counts");
  assert.equal(partial.reports.length, 0);
  assert.throws(() => loadLedger("{"), /Nothing was replaced/);
  assert.equal(loadLedger(null).proofs["PW-0901"]?.by, initialLedger().proofs["PW-0901"]?.by);
});
