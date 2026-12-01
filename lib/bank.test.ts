import assert from "node:assert/strict";
import { test } from "node:test";
import { ceoAlerts } from "./centre";
import { coverMap, makeExit, makePass, orderFlag, outsideLines, parseInvoices, parseOrders, parseStatement, payFileCsv, payFilePain, reflect, sealText } from "./bank";
import { authorChange, bindCompany, initialLedger, liveFlags, releaseBlock, todayStamp, useCompanyBooks, watchGap, type Ledger, type Payment, type Vendor } from "./ledger";

const vendor: Vendor = {
  id: "harborlight",
  name: "Harborlight Technical Services",
  cac: "RC 992110",
  tin: "00912-INVALID",
  tinValid: false,
  incorporated: "1 Jun 2022",
  firstPaid: "14 Jun 2022",
  shelf: false,
  bank: "Access",
  accountName: "Harborlight Technical Services",
  accountNumber: "2041198834",
  directors: "Peter Grant",
  historicalPaid: 1,
};

const bill: Payment = {
  id: "HK-4418",
  vendorId: "harborlight",
  amount: 49_750_000,
  purpose: "Pipeline inspection",
  requestedBy: "Chinedu Okoro",
  site: "Bonny",
  po: "PO-9",
  poAmount: 49_750_000,
  invoice: "HL-8841",
  needsField: true,
  splitGroup: null,
  date: "2026-11-02",
};

const statement = `Date,Debit,Credit,Account,Narration,Reference
05/11/2026,49750000,,2041198834,Pipeline inspection,HK-4418
`;

test("a pasted statement matches one bill and does not call a credit or a near miss a loss", () => {
  const parsed = parseStatement(statement);
  assert.ok("ok" in parsed);
  const lines = parsed.ok;
  const released = { "HK-4418": { at: "2026-11-11", by: "chairman" } };
  const picture = reflect(lines, [bill], [vendor], { released, rejected: {} });
  assert.equal(picture.seenCount, 1);
  assert.equal(picture.leftWithoutBookNaira, 0);
  assert.equal(picture.matches[0].billId, "HK-4418");

  const credit = parseStatement("Date,Debit,Credit,Account\n05/11/2026,,1000,2041198834\n");
  assert.ok("ok" in credit);
  assert.equal(reflect(credit.ok, [bill], [vendor], { released, rejected: {} }).leftWithoutBookNaira, 0);
  assert.equal(reflect(credit.ok, [bill], [vendor], { released, rejected: {} }).inNaira, 1000);

  const untied = parseStatement("Date,Debit,Credit,Narration\n05/11/2026,5000,,TRF 0803123456\n");
  assert.ok("ok" in untied);
  const loose = reflect(untied.ok, [bill], [vendor], { released, rejected: {} });
  assert.equal(loose.leftWithoutBookNaira, 0);
  assert.equal(loose.untiedCount, 1);
  assert.equal(loose.untiedNaira, 5000);
  assert.equal(loose.proved, false);

  const kobo = parseStatement("Date,Debit,Credit,Account\n05/11/2026,100.50,,2041198834\n");
  assert.ok("error" in kobo);

  const bare = parseStatement("Date,Amount\n05/11/2026,49750000\n");
  assert.ok("ok" in bare);
  assert.equal(reflect(bare.ok, [bill], [vendor], { released, rejected: {} }).leftWithoutBookNaira, 0);
  assert.equal(bare.ok[0].direction, "open");
});

test("two bills that both fit are not matched, and a date that is too far is not a loss", () => {
  const twin: Payment = { ...bill, id: "HK-4419" };
  const parsed = parseStatement("2026-11-05, 49750000, out, 2041198834, Pipeline, HK-4418");
  assert.ok("ok" in parsed);
  const both = reflect(parsed.ok, [bill, twin], [vendor], { released: {}, rejected: {} });
  assert.equal(both.matches.length, 0);
  assert.equal(both.leftWithoutBookNaira, 0);
  assert.equal(both.unresolvedCount, 1);
  assert.equal(both.unresolvedNaira, 49_750_000);

  const late = parseStatement("2026-12-31, 49750000, out, 2041198834, Pipeline, HK-4418");
  assert.ok("ok" in late);
  const far = reflect(late.ok, [bill], [vendor], { released: { "HK-4418": {} }, rejected: {} });
  assert.equal(far.matches.length, 0);
  assert.equal(far.leftWithoutBookNaira, 0);
  assert.equal(far.unresolvedCount, 1);

  const other = parseStatement("2026-11-05, 1000, out, 2041198834, Something else, X1");
  assert.ok("ok" in other);
  assert.equal(reflect(other.ok, [bill], [vendor], { released: {}, rejected: {} }).leftWithoutBookNaira, 1000);
});

test("a narration account matches only when it is already the vendor account", () => {
  const parsed = parseStatement("Date,Debit,Credit,Narration\n05/11/2026,49750000,,TRF 2041198834 PIPELINE\n");
  assert.ok("ok" in parsed);
  const picture = reflect(parsed.ok, [bill], [vendor], { released: { "HK-4418": {} }, rejected: {} });
  assert.equal(picture.seenCount, 1);
  assert.equal(picture.leftWithoutBookNaira, 0);
});

test("finance can bring a statement in, cannot wipe it, and a typed reference cannot clear a bill the statement does not show", () => {
  const prev: Ledger = {
    ...initialLedger(),
    role: "finance",
    released: {
      "HK-4418": { at: "2026-11-11", by: "chairman", override: true, reason: "Seen." },
      "HK-4419": { at: "2026-11-11", by: "chairman", override: true, reason: "Seen." },
    },
  };
  const parsed = parseStatement(statement);
  assert.ok("ok" in parsed);
  const brought = authorChange(prev, { ...prev, bankLines: parsed.ok }, "finance", "2026-11-15", "Amaka Briggs");
  assert.ok("ok" in brought);
  assert.equal(brought.ok.paid?.["HK-4418"], "HK-4418");
  assert.match(brought.ok.audit[0].text, /not a live bank connection|statement line matches/);
  const wiped = authorChange(brought.ok, { ...brought.ok, bankLines: [] }, "finance", "2026-11-15", "Amaka Briggs");
  assert.ok("error" in wiped);
  const refused = authorChange(prev, { ...prev, bankLines: parsed.ok }, "procurement", "2026-11-15", "Chinedu Okoro");
  assert.ok("error" in refused);
  const asker = authorChange(prev, { ...prev, bankLines: parsed.ok }, "finance", "2026-11-15", "Chinedu Okoro");
  assert.ok("ok" in asker);
  assert.equal(asker.ok.paid?.["HK-4418"], undefined);
  const fake = authorChange(brought.ok, { ...brought.ok, paid: { ...brought.ok.paid, "HK-4419": "FAKE-REF" } }, "finance", "2026-11-15", "Amaka Briggs");
  assert.ok("error" in fake);
});

test("an order list blocks only a live bill that is not the same order, and a matched statement line covers that bill", () => {
  const orders = parseOrders("PO, Amount, Account\nPO-9, 100000, 0123456789\n");
  assert.ok("ok" in orders);
  const liveVendor: Vendor = { ...vendor, id: "co-1", accountNumber: "0123456789", directors: "Ada Okon", tin: "12345678-0001", incorporated: "2010" };
  const liveBill: Payment = {
    ...bill,
    id: "c",
    vendorId: "co-1",
    amount: 100_000,
    po: "PO-9",
    poAmount: 100_000,
    qty: 10,
    date: "2026-11-15",
    requestedBy: "Junior Staff",
    purpose: "Diesel for the pump house",
  };
  const open: Ledger = { ...initialLedger(), kin: {}, released: {}, rejected: {}, proofs: {}, counts: {} };
  try {
    bindCompany({ name: "Harbour and Sons", live: true, vendors: [liveVendor], payments: [liveBill], seats: {} });
    assert.equal(orderFlag(liveBill, [], liveVendor.accountNumber), null);
    assert.equal(liveFlags(liveBill, { ...open, orders: orders.ok }).some((flag) => flag.code === "order"), false);
    const wrong: Payment = { ...liveBill, amount: 100_001 };
    assert.ok(liveFlags(wrong, { ...open, orders: orders.ok }).some((flag) => flag.code === "order"));
    const line = parseStatement("2026-11-15, 100000, out, 0123456789, Diesel, c");
    assert.ok("ok" in line);
    const covered = liveFlags(liveBill, { ...open, bankLines: line.ok });
    assert.equal(covered.some((flag) => flag.code === "outside"), false);
    assert.ok(covered.some((flag) => flag.code === "signed"));
  } finally {
    useCompanyBooks([], [], false);
  }
});

test("the payment file carries only a bill that fits, and the seal changes when a naira changes", async () => {
  const made = payFilePain("Harbour & Sons", "2026-11-16", [
    {
      id: "HK-4418",
      debtorAccount: "0123456789",
      debtorName: "Obajana",
      creditorAccount: "GB29NWBK60161331926819",
      creditorName: "A & B Supplies",
      amount: 1000,
      purpose: "Diesel",
    },
    {
      id: "BAD",
      debtorAccount: "12",
      debtorName: "Obajana",
      creditorAccount: "0123456789",
      creditorName: "Short",
      amount: 1000,
      purpose: "No",
    },
  ]);
  assert.equal(made.count, 1);
  assert.equal(made.total, 1000);
  assert.match(made.leftOut[0], /BAD/);
  assert.match(made.xml, /<EndToEndId>HK-4418<\/EndToEndId>/);
  assert.match(made.xml, /<InstdAmt Ccy="NGN">1000\.00<\/InstdAmt>/);
  assert.equal(made.xml.includes("A &" + "amp; B Supplies"), true);
  assert.equal(made.xml.includes("Harbour &" + "amp; Sons"), true);
  assert.match(made.xml, /<IBAN>GB29NWBK60161331926819<\/IBAN>/);
  assert.equal(made.xml.includes("BAD"), false);
  assert.equal(made.xml.includes("<NbOfTxs>1</NbOfTxs>"), true);
  const again = payFilePain("Harbour & Sons", "2026-11-16", [
    {
      id: "HK-4418",
      debtorAccount: "0123456789",
      debtorName: "Obajana",
      creditorAccount: "GB29NWBK60161331926819",
      creditorName: "A & B Supplies",
      amount: 1000,
      purpose: "Diesel",
    },
  ]);
  assert.equal(again.xml, made.xml);
  const seal = await sealText(made.xml);
  const moved = payFilePain("Harbour & Sons", "2026-11-16", [
    {
      id: "HK-4418",
      debtorAccount: "0123456789",
      debtorName: "Obajana",
      creditorAccount: "GB29NWBK60161331926819",
      creditorName: "A & B Supplies",
      amount: 1001,
      purpose: "Diesel",
    },
  ]);
  assert.notEqual(await sealText(moved.xml), seal);
  assert.equal((await sealText(made.xml)).length, 64);
});

test("a dollar file names the currency and the bank code, and it does not convert", () => {
  const made = payFilePain("Starlink", "2026-11-16", [
    {
      id: "SL-1",
      debtorAccount: "GB29NWBK60161331926819",
      debtorName: "Starlink",
      debtorBic: "CHASUS33",
      creditorAccount: "12345678",
      creditorName: "A vendor",
      amount: 50,
      purpose: "Terminal",
    },
  ], "USD");
  assert.equal(made.currency, "USD");
  assert.deepEqual(made.ids, ["SL-1"]);
  assert.match(made.xml, /Ccy="USD"/);
  assert.match(made.xml, /<BIC>CHASUS33<\/BIC>/);
  assert.equal(made.xml.includes("NGN"), false);
});

test("only the owner seals the payment file, and a sealed file cannot be wiped", () => {
  const liveVendor: Vendor = { ...vendor, id: "co-1", accountNumber: "2041198834" };
  const liveBill: Payment = { ...bill, id: "c", vendorId: "co-1", site: "Escravos", amount: 1000, needsField: false };
  const open: Ledger = {
    ...initialLedger(),
    role: "chairman",
    released: { c: { at: "2026-11-16", by: "chairman", override: true, reason: "Seen." } },
    rejected: {},
    plants: [{ id: "plt-0123456789", name: "Escravos", account: "0123456789", bic: "CHASUS33" }],
  };
  try {
    bindCompany({ name: "Chevron Escravos", live: true, vendors: [liveVendor], payments: [liveBill], seats: {} });
    const named = authorChange(open, { ...open, currency: "USD" }, "chairman", "2026-11-16", "Owner");
    assert.ok("ok" in named);
    assert.equal(named.ok.currency, "USD");
    const sealed = authorChange(named.ok, { ...named.ok, issue: true }, "chairman", "2026-11-16", "Owner");
    assert.ok("ok" in sealed);
    assert.deepEqual(sealed.ok.issued?.ids, ["c"]);
    assert.equal(sealed.ok.issued?.currency, "USD");
    assert.equal(sealed.ok.issue, undefined);
    const staff = authorChange(sealed.ok, { ...sealed.ok, currency: "NGN" }, "finance", "2026-11-16", "Amaka Briggs");
    assert.ok("error" in staff);
    const wiped = authorChange(sealed.ok, { ...sealed.ok, issued: undefined }, "chairman", "2026-11-16", "Owner");
    assert.ok("error" in wiped);
  } finally {
    useCompanyBooks([], [], false);
  }
});

test("a dollar debit is not a naira bill, and a dollar bill matches only a dollar line", () => {
  const dollar = { ...bill, amount: 1000, currency: "USD" as const };
  const nairaBill = { ...bill, amount: 1000 };
  const plain = parseStatement("2026-11-16, 1000, out, 2041198834, Diesel, REF1");
  assert.ok("ok" in plain);
  const missed = reflect(plain.ok, [dollar], [vendor], { released: {}, rejected: {}, currency: "USD" });
  assert.equal(missed.matches.length, 0);
  assert.equal(missed.leftWithoutBookCount, 1);
  const tagged = parseStatement("2026-11-16, 1000, out, 2041198834, Diesel, REF1, USD");
  assert.ok("ok" in tagged);
  assert.equal(tagged.ok[0].currency, "USD");
  const hit = reflect(tagged.ok, [dollar], [vendor], { released: { "HK-4418": {} }, rejected: {}, currency: "USD" });
  assert.equal(hit.matches.length, 0);
  assert.equal(hit.besideCount, 1);
  const tied = parseStatement("2026-11-16, 1000, out, 2041198834, Diesel, HK-4418, USD");
  assert.ok("ok" in tied);
  const found = reflect(tied.ok, [dollar], [vendor], { released: { "HK-4418": {} }, rejected: {}, currency: "USD" });
  assert.equal(found.matches.length, 1);
  const wage = parseStatement("2026-11-16, 5000, out, 2041198834, Wages, PAYROLL, USD");
  assert.ok("ok" in wage);
  const payroll = reflect(wage.ok, [dollar], [vendor], { released: {}, rejected: {}, currency: "USD" }, [{ account: "2041198834", amount: 5000, currency: "USD" }]);
  assert.equal(payroll.standingCount, 1);
  assert.equal(payroll.leftWithoutBookCount, 0);
  const naira = reflect(tagged.ok, [nairaBill], [vendor], { released: {}, rejected: {} });
  assert.equal(naira.matches.length, 0);
});

test("an invoice list keeps the currency and refuses a row that does not fit", () => {
  const parsed = parseInvoices("Vendor, Amount, Currency, Invoice, Site, Purpose, Account\nHarbor Mills, 1500000, USD, INV-9, Obajana, Cement supply, 0123456789");
  assert.ok("ok" in parsed);
  assert.equal(parsed.ok[0].currency, "USD");
  assert.equal(parsed.ok[0].amount, 1500000);
  const bad = parseInvoices("Vendor, Amount, Currency, Invoice, Site, Purpose, Account\nHarbor Mills, 1500.50, USD, INV-8, Obajana, Cement supply, 0123456789");
  assert.ok("error" in bad);
  const other = parseInvoices("Vendor, Amount, Currency, Invoice, Site, Purpose, Account\nHarbor Mills, 1500, JPY, INV-7, Obajana, Cement supply, 0123456789");
  assert.ok("error" in other);
});

test("finance seals at or under the line, and a larger bill stays with the owner", () => {
  const liveVendor: Vendor = { ...vendor, id: "co-1", accountNumber: "2041198834" };
  const liveBill: Payment = { ...bill, id: "c", vendorId: "co-1", site: "Escravos", amount: 1000, needsField: false };
  const open: Ledger = {
    ...initialLedger(),
    role: "chairman",
    line: 50_000_000,
    released: { c: { at: "2026-11-16", by: "chairman", override: true, reason: "Seen." } },
    rejected: {},
    plants: [{ id: "plt-0123456789", name: "Escravos", account: "0123456789" }],
  };
  try {
    bindCompany({ name: "Chevron Escravos", live: true, vendors: [liveVendor], payments: [liveBill], seats: {} });
    const refused = authorChange(open, { ...open, issue: true }, "finance", "2026-11-16", "Amaka Briggs");
    assert.ok("error" in refused);
    const armed = authorChange(open, { ...open, deputySeal: true }, "chairman", "2026-11-16", "Owner");
    assert.ok("ok" in armed);
    const sealed = authorChange({ ...armed.ok, role: "finance" }, { ...armed.ok, role: "finance", issue: true }, "finance", "2026-11-16", "Amaka Briggs");
    assert.ok("ok" in sealed);
    assert.deepEqual(sealed.ok.issued?.ids, ["c"]);
    const large: Payment = { ...liveBill, id: "d", amount: 80_000_000 };
    bindCompany({ name: "Chevron Escravos", live: true, vendors: [liveVendor], payments: [liveBill, large], seats: {} });
    const withLarge: Ledger = { ...sealed.ok, released: { ...sealed.ok.released, d: { at: "2026-11-16", by: "chairman", override: true, reason: "Seen." } } };
    const blocked = authorChange({ ...withLarge, role: "finance" }, { ...withLarge, role: "finance", issue: true }, "finance", "2026-11-16", "Amaka Briggs");
    assert.ok("error" in blocked);
    assert.match(blocked.error, /owner/);
  } finally {
    useCompanyBooks([], [], false);
  }
});

test("account watch flags a debit that matches no bill, and stays quiet when it is off", () => {
  const parsed = parseStatement("2026-11-05, 1000, out, 2041198834, Unknown transfer, X9");
  assert.ok("ok" in parsed);
  const quiet = { ...initialLedger(), bankLines: parsed.ok };
  assert.equal(ceoAlerts(quiet).some((alert) => alert.title.includes("Call the bank")), false);
  const watching = { ...quiet, watch: true };
  const alert = ceoAlerts(watching).find((row) => row.title.includes("Call the bank"));
  assert.ok(alert);
  assert.match(alert.detail, /stop it or recall it/);
  const loose = parseStatement("Date,Debit,Credit,Narration\n05/11/2026,5000,,TRF\n");
  assert.ok("ok" in loose);
  const untied = ceoAlerts({ ...watching, bankLines: loose.ok }).find((row) => row.detail.includes("no account"));
  assert.ok(untied);
  const chain = parseStatement("Date,Debit,Credit,Account,Narration,Balance\n05/11/2026,1000,,2041198834,Diesel,9000\n06/11/2026,,500,2041198834,Refund,9500\n");
  assert.ok("ok" in chain);
  assert.equal(chain.ok[0].balance, 9000);
  assert.equal(reflect(chain.ok, [], [], { released: {}, rejected: {} }).proved, true);
  const gap = parseStatement("Date,Debit,Credit,Account,Narration,Balance\n05/11/2026,1000,,2041198834,Diesel,9000\n06/11/2026,1000,,2041198834,Again,7000\n");
  assert.ok("error" in gap);
  assert.match(gap.error, /missing line/);
  const turned = authorChange({ ...initialLedger(), role: "chairman" }, { ...initialLedger(), watch: true }, "chairman", "2026-11-15", "Owner");
  assert.ok("ok" in turned);
  assert.equal(turned.ok.watch, true);
  const blocked = authorChange(turned.ok, { ...turned.ok, watch: false }, "finance", "2026-11-15", "Amaka Briggs");
  assert.ok("error" in blocked);
});

// A standing order runs on a day from 1 to 28, so there is no such order to test on the 29th to the 31st.
test("the bank app and a standing order cannot walk around the book", { skip: Number(todayStamp().slice(8, 10)) > 28 ? "standing orders run on days 1 to 28" : false }, () => {
  const day = todayStamp();
  const rent = makeExit({ way: "standing", holder: "Yard rent", account: "0123456789", amount: 5000, day: Number(day.slice(8, 10)), currency: "NGN" });
  const app = makeExit({ way: "app", holder: "Tunde Bakare", amount: 20000, currency: "NGN" });
  assert.ok("ok" in rent && "ok" in app);
  const owner: Ledger = { ...initialLedger(), role: "chairman", watch: true };
  const signed = authorChange(owner, { ...owner, exits: [rent.ok, app.ok], exitsSet: true }, "chairman", day, "Owner");
  assert.ok("ok" in signed);
  assert.equal(signed.ok.exits?.[0].opened, day);
  const statement = parseStatement(`${day}, 5000, out, 0123456789, Yard rent, SO1\n${day}, 9000, out, 2041198834, App transfer, NONE`);
  assert.ok("ok" in statement);
  const pasted = authorChange(signed.ok, { ...signed.ok, bankLines: statement.ok, look: true }, "chairman", day, "Owner");
  assert.ok("ok" in pasted);
  const rentLine = pasted.ok.bankLines?.find((line) => line.amount === 5000);
  const stray = pasted.ok.bankLines?.find((line) => line.amount === 9000);
  assert.ok(rentLine && stray);
  assert.equal(coverMap(pasted.ok.bankLines, pasted.ok.exits, []).get(rentLine.id)?.kind, "standing");
  assert.equal(outsideLines(pasted.ok.bankLines, [], [], pasted.ok, pasted.ok.exits, []).some((line) => line.id === stray.id), true);
  assert.match(watchGap(pasted.ok, day) ?? "", /File what the bank said/);
  assert.match(releaseBlock(bill, pasted.ok) ?? "", /File what the bank said/);
  const recalled = authorChange(
    pasted.ok,
    { ...pasted.ok, answers: { [stray.id]: { at: "", kind: "recalled", holder: "", note: "The bank recalled this debit today." } } },
    "chairman",
    day,
    "Owner",
  );
  assert.ok("ok" in recalled);
  assert.equal(watchGap(recalled.ok, day), null);
  const pass = authorChange(
    { ...recalled.ok, role: "finance" },
    {
      ...recalled.ok,
      role: "finance",
      passes: [{ id: "", at: "", way: "app", holder: "Tunde Bakare", account: "2041198834", amount: 4000, currency: "NGN", exitId: "" }],
    },
    "finance",
    day,
    "Amaka Briggs",
  );
  assert.ok("ok" in pass);
  const passId = pass.ok.passes?.[0].id ?? "";
  assert.match(passId, /^PS-[0-9A-F]{8}$/);
  const own = authorChange(
    { ...pass.ok, role: "chairman" },
    {
      ...pass.ok,
      role: "chairman",
      passes: [...(pass.ok.passes ?? []), { id: "", at: "", way: "app", holder: "Tunde Bakare", account: "2041198834", amount: 1000, currency: "NGN", exitId: "" }],
    },
    "chairman",
    day,
    "Tunde Bakare",
  );
  assert.ok("error" in own);
  assert.match(own.error, /yourself/);
  const paid = parseStatement(`${day}, 4000, out, 2041198834, diesel ${passId}, ${passId}`);
  assert.ok("ok" in paid);
  const again = authorChange(pass.ok, { ...pass.ok, bankLines: [...(pass.ok.bankLines ?? []), ...paid.ok], look: true }, "finance", day, "Amaka Briggs");
  assert.ok("ok" in again);
  assert.equal(coverMap(again.ok.bankLines, again.ok.exits, again.ok.passes).get(paid.ok[0].id)?.kind, "pass");
  const twin = parseStatement(`${day}, 5000, out, 0123456789, Yard rent again, SO2`);
  assert.ok("ok" in twin);
  const rentExit = signed.ok.exits?.find((exit) => exit.way === "standing");
  assert.ok(rentExit);
  assert.equal(coverMap([rentLine, ...twin.ok], [rentExit], []).size, 0);
  const staff = authorChange(owner, { ...owner, exitsSet: true }, "finance", day, "Amaka Briggs");
  assert.ok("error" in staff);
  const named = authorChange(
    pasted.ok,
    { ...pasted.ok, answers: { [stray.id]: { at: "", kind: "named", holder: "Tunde Bakare", note: "The bank named Tunde Bakare on the app." } } },
    "chairman",
    day,
    "Owner",
  );
  assert.ok("ok" in named);
  assert.equal(named.ok.exits?.find((exit) => exit.holder === "Tunde Bakare")?.closed, day);
  const early = parseStatement(`2020-${day.slice(5)}, 5000, out, 0123456789, Old rent, OLD`);
  assert.ok("ok" in early);
  assert.equal(coverMap(early.ok, signed.ok.exits, []).size, 0);
  const quiet = authorChange(recalled.ok, { ...recalled.ok, bankLines: recalled.ok.bankLines, look: true }, "finance", day, "Amaka Briggs");
  assert.ok("ok" in quiet);
  assert.equal(quiet.ok.seenOn, day);
  const made = makePass({ way: "app", holder: "Tunde Bakare", account: "2041198834", amount: 90000, currency: "NGN" }, signed.ok.exits, 0, day);
  assert.ok("error" in made);
});


test("pay file: a supplier name that looks like a formula is written as plain text", () => {
  const csv = payFileCsv([
    { id: "R1", account: "0123456789", accountName: '=HYPERLINK("http://x","go")', amount: 100, purpose: "+cmd|' /C calc'!A0" },
    { id: "R2", account: "0123456789", accountName: "Ada Ltd", amount: 200, purpose: "Diesel" },
  ]);
  const lines = csv.split("\n");
  assert.ok(lines[1].includes(`"'=HYPERLINK(`));
  assert.ok(lines[1].includes(`"'+cmd`));
  assert.ok(lines[2].includes('"Ada Ltd"') && lines[2].includes('"Diesel"'));
});
