import assert from "node:assert/strict";
import { test } from "node:test";
import {
  broughtFresh,
  addKin,
  chainFor,
  confirmBlock,
  countFault,
  departmentOf,
  flagsFor,
  hasRealCount,
  INDUSTRIES,
  LINES,
  LINES_BY_SIZE,
  sectorNote,
  companyLedger,
  initialLedger,
  invoiceFlag,
  goodsLine,
  morningRows,
  naira,
  onThisStep,
  ownerOnly,
  paymentById,
  plainLine,
  priceJump,
  redactNotes,
  releaseBlock,
  sameGoods,
  seatChange,
  setIndustry,
  setRollout,
  statusOf,
  vendorSignals,
  vendorById,
  weekCeiling,
} from "./ledger";

test("naira keeps the second digit under 100 million", () => {
  assert.equal(naira(49_750_000), "₦49.75m");
  assert.equal(naira(6_400_000), "₦6.4m");
  assert.equal(naira(10_400_000_000), "₦10.4bn");
});

test("family vendors and a shared account stay frozen", () => {
  const creek = vendorSignals(vendorById("creekline"));
  const foam = vendorSignals(vendorById("deltafoam"));
  assert.equal(creek.band, "blocked");
  assert.equal(foam.band, "blocked");
  assert.match(creek.lines.join(" "), /brother-in-law/);
  assert.match(foam.lines.join(" "), /same GTBank account/);
});

test("a split just under the line is one bill", () => {
  const ledger = initialLedger();
  const flags = flagsFor(paymentById("HK-4418"), ledger);
  assert.ok(flags.some((flag) => flag.code === "split"));
  assert.ok(flags.some((flag) => flag.code === "dodge"));
  assert.ok(flags.some((flag) => flag.code === "po"));
  assert.equal(statusOf(paymentById("HK-4418"), ledger), "hard");
});

test("an invoice that does not match the order is a hard stop", () => {
  const flags = flagsFor(paymentById("BM-7740"), initialLedger());
  assert.ok(flags.some((flag) => flag.code === "drift"));
});

test("pay does not invent a count, even for the owner", () => {
  const ledger = initialLedger();
  const finance = { ...ledger, role: "finance" as const };
  assert.match(releaseBlock(paymentById("CK-2201"), finance) ?? "", /does not invent a count/);
  assert.match(releaseBlock(paymentById("CK-2201"), ledger) ?? "", /does not invent a count/);
  assert.match(releaseBlock(paymentById("PW-0901"), ledger) ?? "", /does not invent a count/);
  const counted = {
    ...ledger,
    proofs: { ...ledger.proofs, "CK-2201": { at: "2026-11-10", by: "Fatima Lawal" } },
  };
  assert.equal(releaseBlock(paymentById("CK-2201"), counted), null);
  assert.match(releaseBlock(paymentById("CK-2201"), { ...counted, role: "finance" }) ?? "", /Only the owner/);
});

test("an officer’s clean bill still waits for the owner", () => {
  const ledger = initialLedger();
  const finance = { ...ledger, role: "finance" as const };
  assert.equal(statusOf(paymentById("SC-3302"), ledger), "needs-owner");
  assert.match(releaseBlock(paymentById("SC-3302"), finance) ?? "", /Only the owner/);
  assert.equal(releaseBlock(paymentById("SC-3302"), ledger), null);
});

test("two officers on one bill do not make a second key", () => {
  const ledger = initialLedger();
  const flags = flagsFor(paymentById("PW-0901"), ledger);
  assert.ok(flags.some((flag) => flag.code === "ring"));
  assert.equal(statusOf(paymentById("PW-0901"), ledger), "hard");
  assert.match(releaseBlock(paymentById("PW-0901"), { ...ledger, role: "finance" }) ?? "", /does not invent a count/);
  assert.match(releaseBlock(paymentById("PW-0901"), ledger) ?? "", /does not invent a count/);
});

test("a junior bill can still be finished by finance once it is proved", () => {
  const ledger = initialLedger();
  assert.equal(statusOf(paymentById("NK-0144"), ledger), "needs-proof");
  assert.match(releaseBlock(paymentById("NK-0144"), { ...ledger, role: "finance" }) ?? "", /does not invent a count/);
  const proved = {
    ...ledger,
    proofs: { ...ledger.proofs, "NK-0144": { at: "2026-11-10", by: "Ibrahim Musa" } },
  };
  assert.equal(statusOf(paymentById("NK-0144"), proved), "ready");
  assert.equal(releaseBlock(paymentById("NK-0144"), { ...proved, role: "finance" }), null);
});

test("only a gate counter or the owner files a count, never the site or finance", () => {
  const base = initialLedger();
  const counter = { ...base, role: "counter" as const };
  assert.equal(confirmBlock(paymentById("NK-0144"), counter), null);
  assert.match(confirmBlock(paymentById("NK-0144"), { ...base, role: "site" }) ?? "", /Only a gate counter/);
  assert.match(confirmBlock(paymentById("NK-0144"), { ...base, role: "finance" }) ?? "", /Only a gate counter/);
});

test("an officer’s yard signature is paper, not a count", () => {
  const ledger = initialLedger();
  const chain = chainFor(paymentById("PW-0901"), ledger);
  const gate = chain.find((link) => link.id === "gate");
  assert.equal(gate?.state, "paper");
  assert.ok(flagsFor(paymentById("PW-0901"), ledger).some((flag) => flag.code === "counter"));
  const counter = { ...ledger, role: "counter" as const };
  assert.match(confirmBlock(paymentById("PW-0901"), counter) ?? "", /Only the owner/);
  assert.equal(confirmBlock(paymentById("PW-0901"), ledger), null);
});

test("a junior at the gate closes that link and still leaves the owner", () => {
  const ledger = initialLedger();
  const chain = chainFor(paymentById("SC-3302"), ledger);
  assert.equal(chain.find((link) => link.id === "gate")?.state, "done");
  assert.equal(chain.find((link) => link.id === "owner")?.state, "waiting");
  assert.equal(chain.find((link) => link.id === "officers")?.state, "paper");
});

test("one sentence covers every department", () => {
  const ledger = initialLedger();
  assert.equal(departmentOf(paymentById("BM-7740")), "Offshore");
  assert.equal(departmentOf(paymentById("EL-090")), "Electrical");
  assert.equal(departmentOf(paymentById("HR-220")), "People");
  assert.equal(departmentOf(paymentById("CL-018")), "Cleaning");
  assert.equal(statusOf(paymentById("HR-220"), ledger), "hard");
  assert.match(plainLine(paymentById("HR-220"), ledger), /^People\. /);
  assert.match(plainLine(paymentById("CL-018"), ledger), /Nobody outside the bosses/);
  assert.match(plainLine(paymentById("EL-090"), ledger), /^Electrical\. /);
});

test("a new company brought by an officer is not quiet", () => {
  const ledger = initialLedger();
  const bill = paymentById("BL-014");
  assert.equal(vendorSignals(vendorById("bonnyline")).band, "cleared");
  assert.equal(broughtFresh(bill, ledger), true);
  assert.ok(flagsFor(bill, ledger).some((flag) => flag.code === "first"));
  assert.match(plainLine(bill, ledger), /First time this company has been paid/);
  assert.equal(releaseBlock(bill, ledger), null);
  assert.match(releaseBlock(bill, { ...ledger, role: "finance" }) ?? "", /Only the owner/);
  const junior = { ...bill, id: "BL-099", requestedBy: "Ngozi Eze" };
  assert.equal(broughtFresh(junior, ledger), false);
  const paid = { ...ledger, released: { "BL-014": { at: "2026-11-11", by: "chairman" as const, override: true, reason: "He saw it." } } };
  const second = { ...bill, id: "BL-015" };
  assert.equal(broughtFresh(second, paid), false);
});

test("small bills add up across the week", () => {
  const ledger = initialLedger();
  const early = paymentById("DL-301");
  const late = paymentById("DL-303");
  assert.equal(weekCeiling(early, ledger).over, false);
  const lateWeek = weekCeiling(late, ledger);
  assert.equal(lateWeek.over, true);
  assert.equal(lateWeek.kind, "vendor");
  assert.ok(flagsFor(late, ledger).some((flag) => flag.code === "week"));
  assert.match(plainLine(late, ledger), /This vendor's week is over the line/);
  assert.match(releaseBlock(late, { ...ledger, role: "finance" }) ?? "", /Hard stop/);
  assert.equal(releaseBlock(late, ledger), null);
  const countedEarly = {
    ...ledger,
    proofs: { ...ledger.proofs, "DL-301": { at: "2026-11-11", by: "Ibrahim Musa" } },
  };
  assert.equal(releaseBlock(early, { ...countedEarly, role: "finance" }), null);
});

test("the same goods in one week are one bill", () => {
  const ledger = initialLedger();
  const first = paymentById("DS-401");
  const group = sameGoods(first, ledger);
  assert.deepEqual(group.map((item) => item.id), ["DS-401", "DS-402", "DS-403"]);
  assert.equal(new Set(group.map((item) => item.invoice)).size, 3);
  assert.ok(flagsFor(first, ledger).some((flag) => flag.code === "goods"));
  assert.ok(flagsFor(paymentById("DS-403"), ledger).some((flag) => flag.code === "goods"));
  assert.match(goodsLine(first, ledger), /Same diesel, 3 companies, one week/);
  assert.equal(morningRows(group, ledger).length, 1);
  assert.match(releaseBlock(first, { ...ledger, role: "finance" }) ?? "", /Hard stop/);
  assert.equal(releaseBlock(paymentById("DS-402"), ledger), null);
  assert.equal(sameGoods(paymentById("DL-303"), ledger).length, 1);
});

test("a price more than double the last one is red", () => {
  const ledger = initialLedger();
  const bill = paymentById("CB-501");
  const jump = priceJump(bill);
  assert.equal(jump?.last, 20_000);
  assert.equal(jump?.now, 60_000);
  assert.equal(priceJump(paymentById("DS-401")), null);
  assert.ok(flagsFor(bill, ledger).some((flag) => flag.code === "price"));
  assert.match(plainLine(bill, ledger), /Last price was ₦20,000\. This is ₦60,000/);
  assert.match(releaseBlock(bill, { ...ledger, role: "finance" }) ?? "", /Hard stop/);
  assert.equal(releaseBlock(bill, ledger), null);
});

test("a count is a person on the owner's list", () => {
  const ledger = initialLedger();
  assert.equal(hasRealCount(paymentById("SC-3302"), ledger), true);
  assert.equal(hasRealCount(paymentById("BL-014"), ledger), true);
  assert.equal(hasRealCount(paymentById("ED-4410"), ledger), false);
  assert.match(countFault(paymentById("ED-4410"), ledger) ?? "", /already counted two officer bills/);
  assert.match(releaseBlock(paymentById("ED-4410"), ledger) ?? "", /does not invent a count/);
  const typed = {
    ...ledger,
    proofs: { ...ledger.proofs, "NK-0144": { at: "2026-11-10", by: "Ibrahim" } },
  };
  assert.equal(hasRealCount(paymentById("NK-0144"), typed), false);
  const other = {
    ...ledger,
    proofs: { ...ledger.proofs, "ED-4410": { at: "2026-11-19", by: "Fatima Lawal" } },
  };
  assert.equal(hasRealCount(paymentById("ED-4410"), other), true);
});

test("officers cannot move the line, the family list, or a red mark", () => {
  assert.match(ownerOnly("finance") ?? "", /do not move the line/);
  assert.equal(ownerOnly("procurement"), ownerOnly("finance"));
  assert.equal(ownerOnly("chairman"), null);
  const finance = { ...initialLedger(), role: "finance" as const };
  const refused = addKin(finance, "atumafuel", "Director Ebi Atuma is the sister of Amaka Briggs.");
  assert.ok("error" in refused);
  const added = addKin(initialLedger(), "atumafuel", "Director Ebi Atuma is the sister of Amaka Briggs.");
  assert.ok("ok" in added);
  if (!("ok" in added)) return;
  const detail = flagsFor(paymentById("DS-402"), added.ok).find((flag) => flag.code === "vendor")?.detail ?? "";
  assert.match(detail, /sister of Amaka Briggs/);
  assert.match(releaseBlock(paymentById("DS-402"), { ...added.ok, role: "finance" }) ?? "", /Hard stop|does not invent a count|Only the owner/);
});

test("the yard opens first, and fitters and welders are on it", () => {
  const ledger = initialLedger();
  assert.equal(ledger.rollout, 0);
  assert.equal(onThisStep(paymentById("FW-110"), ledger), true);
  assert.equal(onThisStep(paymentById("HK-4418"), ledger), false);
  assert.match(plainLine(paymentById("FW-110"), ledger), /Fitters and welders/);
  const finance = { ...ledger, role: "finance" as const };
  assert.ok("error" in setRollout(finance, 1));
  const next = setRollout(ledger, 1);
  assert.ok("ok" in next);
  if (!("ok" in next)) return;
  assert.equal(onThisStep(paymentById("EL-090"), next.ok), true);
  assert.equal(onThisStep(paymentById("CK-2208"), next.ok), false);
  const last = setRollout(ledger, 3);
  assert.ok("ok" in last && onThisStep(paymentById("CK-2208"), last.ok));
  const other = setIndustry(ledger, "construction");
  assert.ok("ok" in other);
  if (!("ok" in other)) return;
  assert.equal(onThisStep(paymentById("FW-110"), other.ok), false);
  assert.ok(INDUSTRIES.some((item) => item.name === "Agriculture"));
  assert.ok(INDUSTRIES.some((item) => item.trades.includes("Fitters and welders")));
});

test("an officer cannot take the owner's seat or wipe a decision", () => {
  const prev = initialLedger();
  const posed = { ...prev, role: "chairman" as const };
  assert.match(seatChange(prev, posed, "finance") ?? "", /not yours/);
  const wiped = { ...prev, role: "finance" as const, released: {} };
  assert.match(seatChange({ ...prev, role: "finance", released: { "NK-0144": { at: "2026-11-11", by: "finance", override: false, reason: "" } } }, wiped, "finance") ?? "", /cannot be wiped/);
  const line = { ...prev, role: "finance" as const, line: 20_000_000 };
  assert.match(seatChange({ ...prev, role: "finance" }, line, "finance") ?? "", /do not move the line/);
});

test("an officer cannot read a witness note", () => {
  const ledger = initialLedger();
  const hidden = redactNotes(ledger, "finance");
  assert.equal(hidden.reports[0]?.body, "");
  assert.equal(redactNotes(ledger, "chairman").reports[0]?.body, ledger.reports[0]?.body);
});

test("the same invoice number is one bill", () => {
  const first = paymentById("PW-0901");
  const copy = { ...paymentById("BL-014"), invoice: first.invoice };
  const flag = invoiceFlag(copy, [first, copy]);
  assert.equal(flag?.severity, "hard");
  assert.match(flag?.detail ?? "", /also on PW-0901/);
  assert.equal(invoiceFlag(first, [first]), null);
});

test("a freeze stops every payment, and an officer cannot set it", () => {
  const frozen = { ...initialLedger(), frozen: true, role: "chairman" as const };
  assert.match(releaseBlock(paymentById("PW-0901"), frozen) ?? "", /freeze is on/);
  const finance = { ...initialLedger(), role: "finance" as const };
  assert.equal(seatChange(finance, { ...finance, frozen: true }, "finance"), ownerOnly("finance"));
});

test("procurement cannot release", () => {
  const ledger = { ...initialLedger(), role: "procurement" as const };
  assert.match(releaseBlock(paymentById("PW-0901"), ledger) ?? "", /cannot release/);
});

test("sector notes and small owner lines fit Nigerian SMEs", () => {
  assert.deepEqual(LINES_BY_SIZE, [...LINES_BY_SIZE].sort((a, b) => a - b));
  assert.equal(LINES_BY_SIZE[0], 1_000_000);
  assert.equal(LINES[1], 50_000_000);
  for (const item of INDUSTRIES) {
    const note = sectorNote(item.id);
    assert.ok(note.pain.length > 20, item.id);
    assert.ok((LINES as readonly number[]).includes(note.line), item.id);
  }
  assert.ok(INDUSTRIES.some((item) => item.id === "market"));
  assert.equal(sectorNote("market").line, 1_000_000);
  const shop = companyLedger("Aba Test Stores", 1_000_000, "market");
  assert.equal(shop.line, 1_000_000);
  assert.equal(shop.industry, "market");
});
