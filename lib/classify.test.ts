import { test } from "node:test";
import assert from "node:assert/strict";
import { KNOWN_RULES, LABELS, labelForCase, labelForRule } from "./classify";
import { readFileSync, readdirSync } from "node:fs";

test("no rule is ever labelled evidence-supported", () => {
  for (const rule of KNOWN_RULES) assert.notEqual(labelForRule(rule), "evidence_supported", rule);
  assert.notEqual(labelForRule("a_rule_nobody_has_seen"), "evidence_supported");
});

test("an unclassified rule gets the least serious label", () => {
  assert.equal(labelForRule("a_rule_nobody_has_seen"), "anomaly");
});

test("a case is evidence-supported only when closed as confirmed with notes", () => {
  const base = { rule: "repeated_invoice_amount", state: "CLOSED", outcome: "confirmed", noteCount: 2 };
  assert.equal(labelForCase(base), "evidence_supported");
  assert.equal(labelForCase({ ...base, state: "OPEN" }), "anomaly");
  assert.equal(labelForCase({ ...base, outcome: "explained" }), "anomaly");
  assert.equal(labelForCase({ ...base, outcome: "no_action" }), "anomaly");
  assert.equal(labelForCase({ ...base, outcome: null }), "anomaly");
  assert.equal(labelForCase({ ...base, noteCount: 1 }), "anomaly");
});

test("label wording never accuses", () => {
  for (const label of Object.values(LABELS)) {
    const words = `${label.name} ${label.means}`.toLowerCase();
    for (const bad of ["fraud", "theft", "steal", "stole", "thief", "crime", "criminal", "embezzl"]) assert.ok(!words.includes(bad), `${label.name} says ${bad}`);
    assert.ok(label.notMeans.length > 10);
  }
});

test("every rule the database can raise has a label", () => {
  // Reads the migrations: every rule name the two flag functions return must be classified, so a new rule cannot arrive unlabelled.
  const dir = new URL("../db/core/", import.meta.url).pathname;
  const names = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
    const sql = readFileSync(dir + file, "utf8");
    for (const m of sql.matchAll(/select\s+'([a-z_]{6,})'(?:::text)?\s*,\s*'(?:high|medium|low)'/g)) names.add(m[1]);
    for (const m of sql.matchAll(/select\s+s\.id\s*,\s*s\.name\s*,\s*'([a-z_]{6,})'/g)) names.add(m[1]);
  }
  assert.ok(names.size >= 20, `found ${names.size} rule names`);
  for (const name of names) assert.ok(KNOWN_RULES.includes(name), `${name} has no label`);
});
