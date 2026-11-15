import assert from "node:assert/strict";
import { test } from "node:test";
import { bindCompany, companyLedger, isCounter, isLiveBook, isOfficer, listedPayments, useCompanyBooks } from "./ledger";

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
