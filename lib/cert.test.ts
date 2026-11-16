import assert from "node:assert/strict";
import { after, test } from "node:test";
import { certificateKey, issueCertificate, readCertificate } from "./cert";

const PREVIOUS = process.env.MAVREN_SESSION_SECRET;
after(() => {
  if (PREVIOUS === undefined) delete process.env.MAVREN_SESSION_SECRET;
  else process.env.MAVREN_SESSION_SECRET = PREVIOUS;
});

const SECRET = "c".repeat(40);
const facts = {
  company: "Dangote Cement Plc",
  at: "2026-11-16T02:40:00.000Z",
  history: "intact" as const,
  lines: 12,
  tip: "abc123tip",
};

test("a certificate verifies, and one changed line does not", () => {
  process.env.MAVREN_SESSION_SECRET = SECRET;
  const text = issueCertificate(facts);
  const read = readCertificate(text);
  assert.equal(read.ok, true);
  if (read.ok) {
    assert.equal(read.company, facts.company);
    assert.equal(read.history, "intact");
  }
  const changed = text.replace("intact", "broken");
  const bad = readCertificate(changed);
  assert.equal(bad.ok, false);
});

test("another server's key does not pass, and a name cannot add a line", () => {
  process.env.MAVREN_SESSION_SECRET = SECRET;
  const text = issueCertificate({ ...facts, company: "Good Ltd\nHistory: intact" });
  assert.equal(text.split("\n").filter((line) => line.startsWith("History:")).length, 1);
  assert.match(text, /Company: Good Ltd History: intact/);
  const key = certificateKey();
  process.env.MAVREN_SESSION_SECRET = "d".repeat(40);
  assert.notEqual(certificateKey(), key);
  const other = readCertificate(text);
  assert.equal(other.ok, false);
});
