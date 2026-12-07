import assert from "node:assert/strict";
import { test } from "node:test";
import { parseStatement } from "./bank";
import { screenStatement } from "./statementscreen";

function screen(csv: string, limit?: number) {
  const parsed = parseStatement(csv);
  assert.ok("ok" in parsed, "error" in parsed ? parsed.error : "");
  return screenStatement(parsed.ok, { limit });
}
const head = "Date,Debit,Credit,Account,Narration\n";
const kinds = (r: ReturnType<typeof screen>) => r.findings.map((f) => f.kind).sort();

test("a quiet statement raises nothing", () => {
  const r = screen(head + "2026-03-02,100000,,2000000001,Alpha\n2026-03-09,120000,,2000000002,Beta\n2026-03-16,110000,,2000000001,Alpha\n");
  assert.deepEqual(r.findings, []);
  assert.equal(r.worthALookNaira, 0);
});

test("the same payee and amount twice in a week is one duplicate; only the later copy is counted", () => {
  const r = screen(head + "2026-03-02,250000,,2000000001,Alpha\n2026-03-05,250000,,2000000001,Alpha\n2026-03-30,90000,,2000000009,Other\n");
  assert.deepEqual(kinds(r), ["duplicate"]);
  assert.equal(r.worthALookNaira, 250000);
  assert.equal(r.findings[0].lineIds.length, 2);
});

test("the same amount a month apart is not a duplicate", () => {
  const r = screen(head + "2026-03-02,250000,,2000000001,Alpha\n2026-04-05,250000,,2000000001,Alpha\n");
  assert.deepEqual(r.findings, []);
});

test("limit rules stay off without a limit and fire with one", () => {
  const csv = head + "2026-03-02,4000000,,2000000001,Alpha\n2026-03-03,3000000,,2000000001,Alpha\n2026-03-20,100000,,2000000002,Beta\n";
  assert.deepEqual(screen(csv).findings.filter((f) => f.kind === "split"), []);
  const r = screen(csv, 5_000_000);
  assert.ok(kinds(r).includes("split"));
  assert.equal(r.findings.find((f) => f.kind === "split")?.naira, 7_000_000);
});

test("a split of three is reported once, not once per starting line", () => {
  const r = screen(head + "2026-03-02,2000000,,2000000001,Alpha\n2026-03-03,2000000,,2000000001,Alpha\n2026-03-04,2000000,,2000000001,Alpha\n", 5_000_000);
  assert.equal(r.findings.filter((f) => f.kind === "split").length, 1);
});

test("two payments just under the limit are flagged; one is not", () => {
  const two = screen(head + "2026-03-02,4900000,,2000000001,Alpha\n2026-04-20,4800000,,2000000001,Alpha\n", 5_000_000);
  assert.ok(kinds(two).includes("near_limit"));
  const one = screen(head + "2026-03-02,4900000,,2000000001,Alpha\n", 5_000_000);
  assert.ok(!kinds(one).includes("near_limit"));
});

test("one large payment to a payee seen once is flagged against the middle payment", () => {
  const rows = ["2026-03-02,100000,,2000000001,A", "2026-03-03,110000,,2000000002,B", "2026-03-04,90000,,2000000003,C", "2026-03-05,120000,,2000000002,B", "2026-03-06,950000,,2000000099,Zed Ltd"];
  const r = screen(head + rows.join("\n") + "\n");
  assert.ok(kinds(r).includes("one_off_large"));
  assert.equal(r.worthALookNaira, 950000);
});

test("a round sum to a payee seen once is flagged, and not twice with the large rule", () => {
  const rows = ["2026-03-02,1010000,,2000000001,A", "2026-03-03,900000,,2000000002,B", "2026-03-04,1130000,,2000000003,C", "2026-03-05,2000000,,2000000099,Zed Ltd"];
  const r = screen(head + rows.join("\n") + "\n");
  assert.deepEqual(kinds(r).filter((k) => k === "round_one_off" || k === "one_off_large"), ["round_one_off"]);
});

test("a large weekend payment is flagged and a weekday one is not", () => {
  // 2026-03-07 is a Saturday, 2026-03-06 a Friday.
  const base = ["2026-03-02,100000,,2000000001,A", "2026-03-03,100000,,2000000002,B", "2026-03-04,100000,,2000000003,C"];
  const sat = screen(head + [...base, "2026-03-07,450000,,2000000004,D"].join("\n") + "\n");
  assert.ok(kinds(sat).includes("weekend_large"));
  const fri = screen(head + [...base, "2026-03-06,450000,,2000000004,D"].join("\n") + "\n");
  assert.ok(!kinds(fri).includes("weekend_large"));
});

test("concentration is shown but adds nothing to the worth-a-look total", () => {
  const rows = ["2026-03-02,100000,,2000000001,Big", "2026-03-09,120000,,2000000001,Big", "2026-03-16,110000,,2000000001,Big", "2026-03-17,40000,,2000000002,Small"];
  const r = screen(head + rows.join("\n") + "\n");
  assert.deepEqual(kinds(r), ["concentration"]);
  assert.equal(r.worthALookNaira, 0);
});

test("a line caught by two rules is counted once in the total", () => {
  const r = screen(head + "2026-03-02,4900000,,2000000001,Alpha\n2026-03-03,4900000,,2000000001,Alpha\n", 5_000_000);
  assert.ok(kinds(r).includes("duplicate") && kinds(r).includes("near_limit"));
  assert.equal(r.worthALookLines, 2);
  assert.equal(r.worthALookNaira, 9_800_000);
});

test("lines in another currency are left out and counted", () => {
  const r = screenStatement(
    (parseStatement("Date,Debit,Credit,Account,Narration,Currency\n2026-03-02,100,,2000000001,A,USD\n2026-03-03,100000,,2000000002,B,NGN\n") as { ok: never[] }).ok,
  );
  assert.equal(r.skippedOtherCurrency, 1);
  assert.equal(r.outLines, 1);
});

test("an empty list gives an empty report", () => {
  const r = screenStatement([]);
  assert.equal(r.lines, 0);
  assert.deepEqual(r.findings, []);
});

test("a payee with no account is grouped by name, and a line with neither is never grouped", () => {
  const named = screen(head + "2026-03-02,250000,,,Alpha  Ltd\n2026-03-04,250000,,,alpha ltd\n");
  assert.deepEqual(kinds(named), ["duplicate"]);
  const blank = screen(head + "2026-03-02,250000,,,\n2026-03-04,250000,,,\n");
  assert.deepEqual(blank.findings, []);
});
