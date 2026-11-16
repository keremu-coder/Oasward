import assert from "node:assert/strict";
import { test } from "node:test";
import { linesFromFeed, readBooks } from "./books";

const encoder = new TextEncoder();

test("Sage, QuickBooks, a bank file, and an order list come in as the export", async () => {
  const sage = await readBooks("sage.csv", encoder.encode("Date,Reference,Details,Debit,Credit\n15/11/2026,HK-4418,Diesel,1500000,\n"));
  assert.ok("ok" in sage);
  if ("ok" in sage) {
    assert.equal(sage.ok.kind, "bank");
    assert.equal(sage.ok.bank[0].amount, 1500000);
    assert.equal(sage.ok.bank[0].direction, "out");
    assert.equal(sage.ok.bank[0].reference, "HK-4418");
  }

  const quick = await readBooks("quickbooks.csv", encoder.encode("Date,Spent,Received,Description\n11/15/2026,1500000,,Diesel\n"));
  assert.ok("ok" in quick);
  if ("ok" in quick) {
    assert.equal(quick.ok.bank[0].date, "2026-11-15");
    assert.equal(quick.ok.bank[0].direction, "out");
  }

  const ofx = await readBooks(
    "bank.qbo",
    encoder.encode("OFXHEADER:100\n<OFX><ACCTID>0123456789<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261115<TRNAMT>-1500000.00<FITID>HK-4418<MEMO>Diesel</STMTTRN></OFX>"),
  );
  assert.ok("ok" in ofx);
  if ("ok" in ofx) {
    assert.equal(ofx.ok.bank[0].amount, 1500000);
    assert.equal(ofx.ok.bank[0].account, "0123456789");
    assert.equal(ofx.ok.bank[0].reference, "HK-4418");
  }

  const iif = await readBooks("books.iif", encoder.encode("!TRNS\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO\nTRNS\t15/11/2026\t0123456789\tHarbor\t-1500000\tHK-4418\tDiesel\n"));
  assert.ok("ok" in iif);
  if ("ok" in iif) {
    assert.equal(iif.ok.bank[0].direction, "out");
    assert.equal(iif.ok.bank[0].amount, 1500000);
  }

  const orders = await readBooks("orders.csv", encoder.encode("PO,Amount,Account\nPO-100,1500000,0123456789\n"));
  assert.ok("ok" in orders);
  if ("ok" in orders) {
    assert.equal(orders.ok.kind, "orders");
    assert.equal(orders.ok.orders[0].po, "PO-100");
  }

  const old = await readBooks("book.xls", encoder.encode("not excel"));
  assert.ok("error" in old);
});

test("an Excel sheet is read, and kobo that is not whole naira is refused", async () => {
  const serial = String((Date.UTC(2026, 10, 15) - Date.UTC(1899, 11, 30)) / 86400000);
  const shared = `<?xml version="1.0"?><sst><si><t>Date</t></si><si><t>Debit</t></si><si><t>Credit</t></si><si><t>Narration</t></si><si><t>Diesel</t></si></sst>`;
  const sheet = `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row><row r="2"><c r="A2"><v>${serial}</v></c><c r="B2"><v>1500000</v></c><c r="C2"></c><c r="D2" t="s"><v>4</v></c></row></sheetData></worksheet>`;
  const file = await readBooks("statement.xlsx", storeZip([
    { name: "xl/sharedStrings.xml", text: shared },
    { name: "xl/worksheets/sheet1.xml", text: sheet },
  ]));
  assert.ok("ok" in file, "error" in file ? file.error : "");
  if ("ok" in file) {
    assert.equal(file.ok.bank[0].date, "2026-11-15");
    assert.equal(file.ok.bank[0].amount, 1500000);
    assert.equal(file.ok.bank[0].narration, "Diesel");
  }

  const pulled = linesFromFeed(
    [{ amount: 150_000_000, type: "debit", date: "2026-11-15T00:00:00.000Z", narration: "Diesel HK-4418", balance: 850_000_000 }],
    "0123456789",
  );
  assert.ok("ok" in pulled);
  if ("ok" in pulled) assert.equal(pulled.ok[0].amount, 1_500_000);

  const kobo = linesFromFeed([{ amount: 150050, type: "debit", date: "2026-11-15", narration: "odd" }], "0123456789");
  assert.ok("error" in kobo);
});

function storeZip(files: { name: string; text: string }[]): Uint8Array {
  const chunks: number[] = [];
  const u16 = (n: number) => {
    chunks.push(n & 255, (n >> 8) & 255);
  };
  const u32 = (n: number) => {
    u16(n & 65535);
    u16((n >>> 16) & 65535);
  };
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.text);
    chunks.push(0x50, 0x4b, 0x03, 0x04);
    u16(20);
    u16(0);
    u16(0);
    u16(0);
    u16(0);
    u32(0);
    u32(data.length);
    u32(data.length);
    u16(name.length);
    u16(0);
    for (const byte of name) chunks.push(byte);
    for (const byte of data) chunks.push(byte);
  }
  return Uint8Array.from(chunks);
}
