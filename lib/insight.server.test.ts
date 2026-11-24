import assert from "node:assert/strict";
import { test } from "node:test";
import { useCorePool, type Pool } from "./core.server";
import { addNote, closeCase, openCase, overview, sayWhy } from "./insight.server";

const T = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const W = "33333333-3333-4333-8333-333333333333";
const C = "44444444-4444-4444-8444-444444444444";
const company = { tenant: T, owner: ME };

function fake(log: string[], opts: { failWith?: string } = {}): Pool {
  const client = {
    async query(text: string, values?: unknown[]) {
      log.push(text.trim().split(/[\s(]/)[1] + ":" + JSON.stringify(values ?? []));
      if (opts.failWith && /core\.(open_case|add_case_note|close_case)/.test(text)) throw new Error(opts.failWith);
      if (text.includes("from core.cases c")) return { rows: [{ id: C, rule: "paid_after_leaving", subject_id: W, title: "Paid after leaving", state: "OPEN", outcome: null, close_reason: null, opened_by: ME, opener: "Chidi" }] };
      if (text.includes("from core.case_notes n")) return { rows: [{ case_id: C, body: "checking the file", created_at: "2026-11-21T10:00:00Z", display_name: "Chidi" }] };
      if (text.includes("core.insider_flags")) return { rows: [{ rule: "paid_after_leaving", severity: "high", subject_type: "worker", subject_id: W, detail: "left in August" }, { rule: "leaver_account_reused", severity: "medium", subject_type: "worker", subject_id: C, detail: "same account" }] };
      return { rows: [] };
    },
    release() {},
  };
  return { query: client.query, connect: async () => client };
}

test("bad input never reaches the database", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.ok("error" in (await openCase(company, ME, { rule: "Bad Rule", subjectType: "worker", subjectId: W, title: "A title", note: "check it" })));
  assert.ok("error" in (await openCase(company, ME, { rule: "paid_after_leaving", subjectType: "planet", subjectId: W, title: "A title", note: "check it" })));
  assert.ok("error" in (await openCase(company, ME, { rule: "paid_after_leaving", subjectType: "worker", subjectId: "x", title: "A title", note: "check it" })));
  assert.ok("error" in (await openCase(company, ME, { rule: "paid_after_leaving", subjectType: "worker", subjectId: W, title: "abc", note: "check it" })));
  assert.ok("error" in (await openCase(company, ME, { rule: "paid_after_leaving", subjectType: "worker", subjectId: W, title: "A title", note: "no" })));
  assert.ok("error" in (await addNote(company, ME, "x", "a real note")));
  assert.ok("error" in (await addNote(company, ME, C, "no")));
  assert.ok("error" in (await closeCase(company, ME, C, "whatever", "a long enough reason")));
  assert.ok("error" in (await closeCase(company, ME, C, "explained", "short")));
  assert.equal(log.length, 0);
});

test("good input goes to the matching function with the person's own identity", async () => {
  const log: string[] = [];
  useCorePool(fake(log));
  assert.deepEqual(await openCase(company, ME, { rule: "paid_after_leaving", subjectType: "worker", subjectId: W, title: "Paid after leaving", note: "check the HR file" }), { ok: true });
  await addNote(company, ME, C, "the HR file shows August");
  await closeCase(company, ME, C, "confirmed", "the HR file shows August");
  for (const name of ["open_case", "add_case_note", "close_case"]) assert.ok(log.some((x) => x.startsWith("core." + name) && x.includes(ME)), name);
});

test("the overview links findings to their open case; findings only for audit seats", async () => {
  useCorePool(fake([]));
  const o = await overview(company, ME, true);
  assert.equal(o.findings.length, 2);
  assert.equal(o.findings[0].caseId, C);
  assert.equal(o.findings[1].caseId, null);
  assert.equal(o.cases[0].notes[0].body, "checking the file");
  const log: string[] = [];
  useCorePool(fake(log));
  assert.equal((await overview(company, ME, false)).findings.length, 0);
  assert.equal(log.some((x) => x.includes("insider_flags")), false);
});

test("a seat that is not an audit seat sees only the cases it opened", async () => {
  useCorePool(fake([]));
  assert.equal((await overview(company, "99999999-9999-4999-8999-999999999999", false)).cases.length, 0);
  assert.equal((await overview(company, ME, false)).cases.length, 1);
});

test("refusals are plain sentences with no database text", async () => {
  useCorePool(fake([], { failWith: "separation_of_duties: the person who opened a case cannot close it" }));
  const out = await closeCase(company, ME, C, "explained", "a long enough reason");
  assert.ok("error" in out && out.error.startsWith("The person who opened a case cannot close it"));
  assert.equal(sayWhy(new Error("boom secret detail")), "That did not work. Nothing was changed.");
});
