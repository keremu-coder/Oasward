import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import React from "react";
import { renderToString } from "react-dom/server";

import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

let ui: any;

before(async () => {
  const dir = join(root, ".screen-bundle");
  mkdirSync(dir, { recursive: true });
  const outfile = join(dir, "screens.mjs");
  await esbuild.build({
    absWorkingDir: root,
    entryPoints: ["lib/screen-entry.tsx"],
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    outfile,
    external: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
    alias: { "next/link": join(root, "lib/link-stub.tsx") },
    plugins: [
      {
        name: "at",
        setup(build) {
          build.onResolve({ filter: /^@\// }, (args) => {
            const base = join(root, args.path.slice(2));
            const file = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`].find((item) => existsSync(item));
            return { path: file ?? base };
          });
        },
      },
    ],
  });
  ui = await import(pathToFileURL(outfile).href);
});

const ROLES = ["chairman", "finance", "procurement", "site", "witness", "counter"] as const;
const PANELS = ["command", "suppliers", "prices", "insiders", "alerts", "match", "materials", "record", "door", "week", "gates", "bank", "lock"] as const;
const MARK: Record<(typeof PANELS)[number], string> = {
  command: "Top threats",
  suppliers: "Check a new supplier",
  prices: "above a proven unit price",
  insiders: "No one has asked for a bill yet",
  alerts: "A new red bill",
  match: "scan",
  materials: "This is not a warehouse",
  record: "Check the record",
  door: "Make the company key",
  week: "Week for the owner",
  gates: "A live bill stays shut",
  bank: "This book does not sit on the account",
  lock: "The payment freeze stops Oasward from releasing payments",
};

function noop() {}

function paint(node: React.ReactNode, label: string): string {
  let html = "";
  try {
    html = renderToString(node);
  } catch (error) {
    const message = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
    assert.fail(`${label}: ${message}`);
  }
  assert.ok(html.length > 40, `${label} rendered almost nothing`);
  return html;
}

function practice() {
  ui.bindCompany({ live: false });
  return ui.initialLedger();
}

function liveEmpty() {
  ui.bindCompany({ live: true, name: "Harbour Test", vendors: [], payments: [], seats: { amaka: "Ada Okonkwo" } });
  return ui.companyLedger("Harbour Test", ui.LINES[1], "trade");
}

test("practice company renders every screen without throwing", () => {
  const ledger = practice();
  assert.equal(ui.roleById(ledger.role).label.length > 0, true);

  for (const payment of ui.listedPayments()) {
    const vendor = ui.vendorById(payment.vendorId);
    assert.equal(vendor.id, payment.vendorId);
    for (const role of ROLES) {
      const book = { ...ledger, role };
      ui.statusOf(payment, book);
      ui.flagsFor(payment, book);
      ui.releaseBlock(payment, book);
      ui.confirmBlock(payment, book);
      ui.chainFor(payment, book);
      ui.goodsLine(payment, book);
    }
  }
  ui.morningRows(ui.listedPayments(), ledger);
  ui.totals(ledger);
  ui.familyLines(ledger);
  for (const vendor of ui.listedVendors()) {
    ui.vendorSignals(vendor, ledger);
    ui.supplierChecks(vendor, ledger);
  }
  for (const role of ROLES) {
    const book = { ...ledger, role };
    ui.todayCards(book);
    ui.growthLine(book);
    ui.growthLines(book);
    ui.threatLevel(book);
    ui.moneyBoard(book);
    ui.cashPicture(book);
    ui.ceoAlerts(book);
    ui.accountHistory(book);
    ui.topThreats(book);
    ui.activityFeed(book);
    ui.openBills(book);
    ui.priceRows(book);
    ui.insiderRows(book);
    ui.threeWay(book);
    ui.materials(book);
    ui.dueOut(book);
    ui.weeklyLines(book, "Practice");
    ui.recordSentence(ui.recordState(book.audit));
  }
  ui.freshVendor({ name: "New Yard", tin: "", tinValid: false, accountName: "", accountNumber: "", directors: "", shelf: false });
  ui.knownVendors();

  for (const industry of ui.INDUSTRIES) {
    const moved = ui.setIndustry(ledger, industry.id);
    assert.ok("ok" in moved, industry.id);
  }
  for (let step = 0; step < ui.ROLLOUT.length; step += 1) {
    const moved = ui.setRollout(ledger, step);
    assert.ok("ok" in moved || "error" in moved);
  }
  const kin = ui.listedVendors()[0];
  const added = ui.addKin(ledger, kin.id, "The chairman's brother owns this company.");
  assert.ok("ok" in added || "error" in added);

  const today = paint(
    React.createElement(ui.Centre, { ledger, offline: false, company: "Practice", onOpen: noop, onFreeze: noop, onChange: noop }),
    "practice today",
  );
  assert.match(today, /Today/);
  assert.doesNotMatch(today, /Application error/);

  for (const panel of PANELS) {
    const html = paint(
      React.createElement(ui.Centre, {
        ledger,
        offline: false,
        company: "Practice",
        onOpen: noop,
        onFreeze: noop,
        onChange: noop,
        opened: { today: false, panel },
      }),
      `practice ${panel}`,
    );
    if (panel === "insiders") assert.match(html, /Watch|Quiet|No one has asked/);
    else if (panel === "match") assert.match(html, /Agrees|>No</);
    else assert.match(html, new RegExp(MARK[panel].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }

  for (const role of ROLES) {
    const book = { ...ledger, role };
    const html = paint(
      React.createElement(ui.Centre, { ledger: book, offline: true, company: "Practice", onOpen: noop, onFreeze: noop, onChange: noop }),
      `practice today ${role}`,
    );
    assert.match(html, /Today|Nothing needs you|Everything is held|A bill|Name the other/);
    paint(React.createElement(ui.BankPanel, { ledger: book, company: "Practice", onChange: noop }), `practice bank ${role}`);
  }

  const figures = ui.totals(ledger);
  paint(React.createElement(ui.TodayView, { ledger, onOpen: noop, onIndustry: noop, onRollout: noop }), "today tab");
  paint(React.createElement(ui.DepartmentsView, { ledger, onOpen: noop }), "teams");
  paint(
    React.createElement(ui.DeskView, { ledger, hard: figures.hard, ready: figures.ready, released: figures.released, onLine: noop }),
    "rules",
  );
  paint(React.createElement(ui.ChannelView, { ledger }), "channel");
  paint(React.createElement(ui.VendorList, { ledger }), "vendors");
  paint(
    React.createElement(ui.OwnerLocks, { ledger, vendorId: kin.id, sentence: "", onVendor: noop, onSentence: noop, onLine: noop, onFreeze: noop }),
    "family",
  );
  paint(
    React.createElement(ui.OfferView, {
      buyer: "small",
      sites: 1,
      companies: 1,
      volume: "under",
      billing: "year",
      onBilling: noop,
      onBuyer: noop,
      onSites: noop,
      onCompanies: noop,
      onVolume: noop,
    }),
    "offer",
  );
  for (const customer of ui.CUSTOMERS) {
    for (const billing of ui.BILLING) {
      for (const volume of ui.VOLUME) ui.offerLine(customer.id, 2, 2, volume.id, billing.id);
    }
  }
  paint(
    React.createElement(ui.RecordView, {
      ledger,
      note: "",
      people: [{ id: "amaka", name: "Finance", hasCode: true }],
      seatWho: "amaka",
      seatCode: "",
      addName: "",
      addRole: "finance",
      seatsUsed: 7,
      seatsIncluded: 60,
      onSeatWho: noop,
      onSeatCode: noop,
      onAddName: noop,
      onAddRole: noop,
      onGive: noop,
      onAdd: noop,
      onRemove: noop,
      onNote: noop,
      onSpeak: noop,
      onReset: noop,
      onAway: noop,
    }),
    "notes",
  );

  for (const role of ROLES) {
    const book = { ...ledger, role };
    for (const payment of ui.listedPayments()) {
      for (const open of [false, true]) {
        paint(
          React.createElement(ui.HoldCard, {
            payment,
            ledger: book,
            open,
            reason: "",
            counter: ui.COUNTERS[0]?.name ?? "",
            countQty: "",
            live: false,
            ticketNo: "",
            onToggle: noop,
            onReason: noop,
            onCounter: noop,
            onCountQty: noop,
            onTicket: noop,
            onRelease: noop,
            onRefuse: noop,
            onConfirm: noop,
            onTicketFile: noop,
          }),
          `bill ${payment.id} ${role} ${open ? "open" : "shut"}`,
        );
      }
    }
  }

  const openRows = ui.listedPayments().filter((payment: { id: string }) => {
    const status = ui.statusOf(payment, ledger);
    return status !== "released" && status !== "rejected";
  });
  for (const payment of ui.morningRows(openRows, ledger)) ui.goodsLine(payment, ledger);
  for (const name of ui.DEPARTMENTS) assert.equal(typeof name, "string");

  const same = ui.authorChange(ledger, ledger, "chairman", "2026-11-16", "Chairman");
  assert.ok("ok" in same || "error" in same);

  const frozen = { ...ledger, frozen: true };
  const held = paint(
    React.createElement(ui.Centre, { ledger: frozen, offline: false, company: "Practice", onOpen: noop, onFreeze: noop, onChange: noop }),
    "frozen today",
  );
  assert.match(held, /Everything is held|Payments frozen/);

  const parsed = ui.parseStatement("Date,Debit,Credit,Account,Narration,Balance\n05/11/2026,1000,,0123456789,Diesel,9000\n");
  assert.ok("ok" in parsed, "error" in parsed ? parsed.error : "");
  if ("ok" in parsed) {
    const withBank = { ...ledger, bankLines: parsed.ok, watch: true, look: true };
    paint(
      React.createElement(ui.Centre, {
        ledger: withBank,
        offline: false,
        company: "Practice",
        onOpen: noop,
        onFreeze: noop,
        onChange: noop,
        opened: { today: false, panel: "bank" },
      }),
      "practice with a statement",
    );
    paint(React.createElement(ui.BankPanel, { ledger: withBank, company: "Practice", onChange: noop }), "bank panel with a statement");
    ui.cashPicture(withBank);
    ui.accountHistory(withBank);
    ui.todayCards(withBank);
  }
});

test("a company with no bills yet still renders", () => {
  const ledger = liveEmpty();
  const today = paint(
    React.createElement(ui.Centre, { ledger, offline: false, company: "Harbour Test", onOpen: noop, onFreeze: noop, onChange: noop }),
    "empty company today",
  );
  assert.match(today, /Today/);
  for (const panel of PANELS) {
    const html = paint(
      React.createElement(ui.Centre, {
        ledger,
        offline: false,
        company: "Harbour Test",
        onOpen: noop,
        onFreeze: noop,
        onChange: noop,
        opened: { today: false, panel },
      }),
      `empty ${panel}`,
    );
    if (panel === "insiders") assert.match(html, /No one has asked|Quiet|Watch/);
    else if (panel === "match") assert.ok(html.length > 40);
    else assert.match(html, new RegExp(MARK[panel].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  paint(React.createElement(ui.TodayView, { ledger, onOpen: noop, onIndustry: noop, onRollout: noop }), "empty today tab");
  paint(React.createElement(ui.DepartmentsView, { ledger, onOpen: noop }), "empty teams");
  paint(React.createElement(ui.ChannelView, { ledger }), "empty channel");
  paint(React.createElement(ui.VendorList, { ledger }), "empty vendors");
  paint(React.createElement(ui.BankPanel, { ledger, company: "Harbour Test", onChange: noop }), "empty bank");
  ui.todayCards(ledger);
  ui.threatLevel(ledger);
  ui.priceRows(ledger);
  ui.insiderRows(ledger);
  ui.threeWay(ledger);
});

test("the signed-out door renders", () => {
  ui.bindCompany({ live: false });
  const first = paint(React.createElement(ui.Desk), "first paint");
  assert.match(first, /Opening/);
  assert.doesNotMatch(first, /Sign in/);
  const html = paint(React.createElement(ui.Desk, { startReady: true }), "door");
  assert.match(html, /Sign in|Set up your company/);
  const legal = paint(React.createElement(ui.LegalLinks), "legal");
  assert.match(legal, /href/);
});

test("the owner's home, dock and one-bill flow render for a practice book, an empty book and a frozen book", () => {
  const practiceBook = { ...practice(), role: "chairman" };
  const noop2 = () => undefined;
  const home = paint(React.createElement(ui.Home, { ledger: practiceBook, company: "Practice", onDecide: noop2, onFreeze: noop2 }), "home");
  assert.match(home, /bills? need(<!-- -->)? ?(<!-- -->)? ?your answer/);
  assert.match(home, />Decide</);
  const dock = paint(React.createElement(ui.Dock, { view: "home", ledger: practiceBook, onGo: noop2 }), "dock");
  assert.match(dock, /Decide/);
  const decide = paint(React.createElement(ui.Decide, { ledger: practiceBook, onRelease: noop2, onRefuse: noop2, onDone: noop2 }), "decide");
  assert.match(decide, /Oasward advises/);
  assert.match(decide, /Refuse/);
  paint(React.createElement(ui.MoreView, { onOpen: noop2 }), "more");

  const frozen = paint(React.createElement(ui.Home, { ledger: { ...practiceBook, frozen: true }, company: "Practice", onDecide: noop2, onFreeze: noop2 }), "frozen home");
  // Until the server answers, the control claims nothing: it does not say "on" or "off" before it has been told.
  assert.match(frozen, /Checking the payment freeze/);
  assert.doesNotMatch(frozen, /Freeze off/);

  const empty = { ...liveEmpty(), role: "chairman" };
  const clear = paint(React.createElement(ui.Home, { ledger: empty, company: "Harbour Test", onDecide: noop2, onFreeze: noop2 }), "empty home");
  assert.doesNotMatch(clear, /All clear/);
  assert.match(clear, /Some checks have not completed|Bank activity/);
  const none = paint(React.createElement(ui.Decide, { ledger: empty, onRelease: noop2, onRefuse: noop2, onDone: noop2 }), "empty decide");
  assert.match(none, /No bills are waiting for your answer/);
  assert.match(none, /does not mean the company has no risks/);
});

test("Home greets by the device's hour: morning, afternoon, evening", () => {
  const at = (hour: number) => new Date(2026, 11, 22, hour, 30).getTime();
  assert.equal(ui.greeting(at(6)), "Good morning");
  assert.equal(ui.greeting(at(11)), "Good morning");
  assert.equal(ui.greeting(at(12)), "Good afternoon");
  assert.equal(ui.greeting(at(16)), "Good afternoon");
  assert.equal(ui.greeting(at(17)), "Good evening");
  assert.equal(ui.greeting(at(23)), "Good evening");
});

test("the Home page title is the greeting and the company name stays visible on the page", () => {
  const book = { ...practice(), role: "chairman" };
  const noop = () => undefined;
  const home = paint(React.createElement(ui.Home, { ledger: book, company: "Harbour Test", onDecide: noop, onFreeze: noop }), "home title");
  assert.match(home, /Good (morning|afternoon|evening)/);
  assert.match(home, /Harbour Test/);
});
