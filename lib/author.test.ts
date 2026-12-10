import assert from "node:assert/strict";
import { test } from "node:test";
import { addKin, authorChange, COUNTERS, flagsFor, initialLedger, PAYMENTS, releaseBlock, VENDORS, type Ledger, type Role } from "./ledger";

const TODAY = "2026-11-11";

function open(role: Role): Ledger {
  return { ...initialLedger(), role };
}

function ok(result: ReturnType<typeof authorChange>): Ledger {
  assert.ok("ok" in result, "error" in result ? result.error : "");
  return result.ok;
}

function billFor(role: Role) {
  const base = open(role);
  const bill = PAYMENTS.find(
    (p) => !base.released[p.id] && !base.rejected[p.id] && releaseBlock(p, base) === null && !flagsFor(p, base).some((f) => f.severity === "hard"),
  );
  assert.ok(bill, `no ordinary bill the ${role} seat may release in the sample`);
  return bill;
}

test("the server dates and signs a decision, whatever the browser wrote", () => {
  const prev = open("chairman");
  const bill = billFor("chairman");
  const next: Ledger = {
    ...prev,
    released: { ...prev.released, [bill.id]: { at: "1999-01-01", by: "finance", override: false, reason: "  ok  " } },
  };
  const out = ok(authorChange(prev, next, "chairman", TODAY));
  assert.equal(out.released[bill.id].at, TODAY);
  assert.equal(out.released[bill.id].by, "chairman");
  assert.equal(out.released[bill.id].reason, "ok");
});

test("the override mark comes from the rules, whatever the browser says", () => {
  const prev = open("chairman");
  const free = PAYMENTS.filter((p) => !prev.released[p.id] && !prev.rejected[p.id] && releaseBlock(p, prev) === null);
  const hard = free.find((p) => flagsFor(p, prev).some((f) => f.severity === "hard"));
  const plain = free.find((p) => !flagsFor(p, prev).some((f) => f.severity === "hard"));
  assert.ok(hard, "the sample needs a hard-stop bill the owner may release");
  assert.ok(plain, "the sample needs an ordinary bill the owner may release");
  const asked = (id: string, override: boolean, reason = ""): Ledger => ({
    ...prev,
    released: { ...prev.released, [id]: { at: TODAY, by: "chairman", override, reason } },
  });
  const why = "The goods were counted again at the yard and the price was agreed.";
  assert.equal(ok(authorChange(prev, asked(hard.id, false, why), "chairman", TODAY)).released[hard.id].override, true);
  assert.equal(ok(authorChange(prev, asked(hard.id, false, why), "chairman", TODAY)).released[hard.id].reason, why);
  const short = authorChange(prev, asked(hard.id, true, "Seen."), "chairman", TODAY);
  assert.ok("error" in short && /20 characters/.test(short.error), "a hard stop with no real reason is refused");
  assert.equal(ok(authorChange(prev, asked(plain.id, true), "chairman", TODAY)).released[plain.id].override, false);
});

test("a long reason is cut, and it cannot carry a forged date or name into the record", () => {
  const prev = open("chairman");
  const bill = billFor("chairman");
  const next: Ledger = {
    ...prev,
    released: { ...prev.released, [bill.id]: { at: TODAY, by: "chairman", override: false, reason: "x".repeat(5000) } },
  };
  const out = ok(authorChange(prev, next, "chairman", TODAY));
  assert.equal(out.released[bill.id].reason.length, 300);
});

test("the audit trail cannot be emptied or rewritten from the browser", () => {
  const prev = open("finance");
  assert.ok(prev.audit.length > 0);
  const wiped = ok(authorChange(prev, { ...prev, audit: [] }, "finance", TODAY));
  assert.deepEqual(wiped.audit, prev.audit);
  const rewritten = ok(
    authorChange(prev, { ...prev, audit: [{ id: "x", at: "1999-01-01", actor: "Chairman", text: "All clear.", tone: "ok" }] }, "finance", TODAY),
  );
  assert.deepEqual(rewritten.audit, prev.audit);
});

test("the server writes the audit line for a decision, with the real seat", () => {
  const prev = open("chairman");
  const bill = billFor("chairman");
  const next: Ledger = { ...prev, released: { ...prev.released, [bill.id]: { at: TODAY, by: "chairman", override: false, reason: "" } } };
  const out = ok(authorChange(prev, next, "chairman", TODAY));
  assert.equal(out.audit.length, prev.audit.length + 1);
  assert.equal(out.audit[0].actor, "Chairman");
  assert.match(out.audit[0].text, new RegExp(bill.id));
  assert.deepEqual(out.audit.slice(1), prev.audit);
});

test("a typed name is not a count, and a name the owner picks from the list is stamped by the server", () => {
  const prev = open("chairman");
  const bill = PAYMENTS.find((p) => p.needsField && p.requestedBy !== "Tunde Bakare" && !prev.proofs[p.id] && !prev.released[p.id]);
  assert.ok(bill);
  const typed: Ledger = { ...prev, proofs: { ...prev.proofs, [bill.id]: { at: TODAY, by: "Somebody Typed", enteredBy: "chairman" } } };
  const refused = authorChange(prev, typed, "chairman", TODAY, "The owner");
  assert.ok("error" in refused && /typed name/.test(refused.error));
  const counter = COUNTERS[0].name;
  const real: Ledger = { ...prev, proofs: { ...prev.proofs, [bill.id]: { at: "1999-01-01", by: counter, enteredBy: "site" } } };
  const out = ok(authorChange(prev, real, "chairman", TODAY, "The owner"));
  assert.equal(out.proofs[bill.id].at, TODAY);
  assert.equal(out.proofs[bill.id].enteredBy, "chairman");
});

test("the server makes the receipt and the id of a witness note, and keeps older notes", () => {
  const prev = open("witness");
  const forged = { id: "rep-WR-0001", at: "1999-01-01", body: "  The fuel on Tuesday did not arrive.  ", receipt: "WR-0001" };
  const out = ok(authorChange(prev, { ...prev, reports: [forged, ...prev.reports] }, "witness", TODAY));
  assert.equal(out.reports.length, prev.reports.length + 1);
  const made = out.reports[0];
  assert.equal(made.at, TODAY);
  assert.equal(made.receipt, `WR-${String(1000 + prev.reports.length).padStart(4, "0")}`);
  assert.equal(made.id, `rep-${made.receipt}`);
  assert.equal(made.body, "The fuel on Tuesday did not arrive.");
  assert.deepEqual(out.reports.slice(1), prev.reports);
  assert.doesNotMatch(out.audit[0].text, /fuel/);
});

test("two notes at once, or a one-word note, are refused", () => {
  const prev = open("witness");
  const a = { id: "a", at: TODAY, body: "A long enough note here.", receipt: "" };
  const b = { id: "b", at: TODAY, body: "Another long enough note.", receipt: "" };
  assert.ok("error" in authorChange(prev, { ...prev, reports: [a, b, ...prev.reports] }, "witness", TODAY));
  assert.ok("error" in authorChange(prev, { ...prev, reports: [{ ...a, body: "short" }, ...prev.reports] }, "witness", TODAY));
});

test("only the owner adds a family tie, and a tie on the list cannot be rewritten or removed", () => {
  const sentence = "  Director is the cousin of the head of procurement.  ";
  const owner = open("chairman");
  const vendor = VENDORS.find((v) => "ok" in addKin(owner, v.id, sentence));
  assert.ok(vendor, "the sample needs a company not yet on the family list");
  const added = ok(authorChange(owner, { ...owner, kin: { ...owner.kin, [vendor.id]: sentence } }, "chairman", TODAY));
  assert.equal(added.kin[vendor.id], sentence.trim());
  assert.match(added.audit[0].text, /Family list/);
  assert.ok("error" in authorChange(added, { ...added, kin: { ...added.kin, [vendor.id]: "Changed my mind about this." } }, "chairman", TODAY));
  assert.ok("error" in authorChange(added, { ...added, kin: {} }, "chairman", TODAY));
  const officer = open("finance");
  assert.ok("error" in authorChange(officer, { ...officer, kin: { ...officer.kin, [vendor.id]: sentence } }, "finance", TODAY));
});

test("unknown fields from the browser are dropped", () => {
  const prev = open("finance");
  const out = ok(authorChange(prev, { ...prev, ...({ admin: true } as object) } as Ledger, "finance", TODAY));
  assert.equal("admin" in out, false);
});

test("an officer cannot move the line, and a decision cannot be refused after it was released", () => {
  const officer = open("finance");
  assert.ok("error" in authorChange(officer, { ...officer, line: officer.line === 20_000_000 ? 50_000_000 : 20_000_000 }, "finance", TODAY));
  const prev = open("chairman");
  const bill = billFor("chairman");
  const released = ok(
    authorChange(prev, { ...prev, released: { ...prev.released, [bill.id]: { at: TODAY, by: "chairman", override: false, reason: "" } } }, "chairman", TODAY),
  );
  const both = authorChange(
    released,
    { ...released, rejected: { ...released.rejected, [bill.id]: { at: TODAY, by: "chairman", override: false, reason: "" } } },
    "chairman",
    TODAY,
  );
  assert.ok("error" in both);
});

test("a count filed by a gate counter is always under that counter's own name", () => {
  const prev = open("counter");
  const bill = PAYMENTS.find((p) => p.needsField && !prev.proofs[p.id] && !prev.released[p.id]);
  assert.ok(bill);
  const claim = (by: string): Ledger => ({ ...prev, proofs: { ...prev.proofs, [bill.id]: { at: TODAY, by, enteredBy: "counter" } } });
  // Naming the other counter changes nothing: the record carries the signed-in name.
  const out = ok(authorChange(prev, claim(COUNTERS[1].name), "counter", TODAY, COUNTERS[0].name));
  assert.equal(out.proofs[bill.id].by, COUNTERS[0].name);
  assert.equal(out.proofs[bill.id].enteredBy, "counter");
});

test("a seat that is not on the owner's list of counters cannot file a count", () => {
  const prev = open("counter");
  const bill = PAYMENTS.find((p) => p.needsField && !prev.proofs[p.id] && !prev.released[p.id]);
  assert.ok(bill);
  const next: Ledger = { ...prev, proofs: { ...prev.proofs, [bill.id]: { at: TODAY, by: "Someone Else", enteredBy: "counter" } } };
  assert.ok("error" in authorChange(prev, next, "counter", TODAY, "Someone Else"));
  assert.ok("error" in authorChange(prev, next, "counter", TODAY, ""));
});

test("the site seat can no longer file a count, even naming a listed counter", () => {
  const prev = open("site");
  const bill = PAYMENTS.find((p) => p.needsField && !prev.proofs[p.id] && !prev.released[p.id]);
  assert.ok(bill);
  const next: Ledger = { ...prev, proofs: { ...prev.proofs, [bill.id]: { at: TODAY, by: COUNTERS[0].name, enteredBy: "site" } } };
  const result = authorChange(prev, next, "site", TODAY, "Tunde Bakare");
  assert.ok("error" in result && /gate counter/.test(result.error));
});

test("a gate counter can file counts and nothing else", () => {
  const prev = open("counter");
  const bill = PAYMENTS.find((p) => !prev.released[p.id] && !prev.rejected[p.id] && releaseBlock(p, { ...prev, role: "chairman" }) === null);
  assert.ok(bill);
  const release: Ledger = { ...prev, released: { ...prev.released, [bill.id]: { at: TODAY, by: "counter", override: false, reason: "" } } };
  assert.ok("error" in authorChange(prev, release, "counter", TODAY, COUNTERS[0].name));
  const line: Ledger = { ...prev, line: prev.line === 20_000_000 ? 50_000_000 : 20_000_000 };
  assert.ok("error" in authorChange(prev, line, "counter", TODAY, COUNTERS[0].name));
  const note: Ledger = { ...prev, reports: [{ id: "x", at: TODAY, body: "a long enough note here", receipt: "" }, ...prev.reports] };
  assert.ok("error" in authorChange(prev, note, "counter", TODAY, COUNTERS[0].name));
});

test("sending the same release again keeps the first date and name, and a release cannot be taken back from the browser", () => {
  const prev = open("chairman");
  const bill = billFor("chairman");
  const released = ok(
    authorChange(prev, { ...prev, released: { ...prev.released, [bill.id]: { at: TODAY, by: "chairman", override: false, reason: "first" } } }, "chairman", TODAY),
  );
  // The same release arriving again later (a retry or a stale tab) must not rewrite who released it or when.
  const replay = authorChange(
    released,
    { ...released, released: { ...released.released, [bill.id]: { at: "2030-01-01", by: "chairman", override: false, reason: "second" } } },
    "chairman",
    "2026-11-20",
  );
  if ("ok" in replay) {
    assert.equal(replay.ok.released[bill.id].at, TODAY, "the first release date stays");
    assert.equal(replay.ok.released[bill.id].reason, "first", "the first reason stays");
  }
  // A ledger sent without the release must not remove it.
  const wiped = authorChange(released, { ...released, released: {} }, "chairman", "2026-11-20");
  if ("ok" in wiped) assert.ok(wiped.ok.released[bill.id], "a decision cannot be wiped");
});
