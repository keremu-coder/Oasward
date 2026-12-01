// Findings and investigation cases in `core`. A finding is a question, not a verdict. The database decides who may open, note and close a case,
// and that the person who opened a case is not the one who closes it. This module checks the input, uses the restricted login, and says why in plain words.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";
import { labelForCase, labelForRule, type Label } from "./classify";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const SUBJECTS = ["worker", "supplier", "payment", "stock_item", "asset", "project"];

const WORDS: Record<string, string> = {
  permission_denied: "Your seat cannot do this step.",
  note_required: "Write a note of at least 5 characters.",
  case_already_open: "This finding already has an open case.",
  case_not_found: "That case was not found.",
  case_closed: "That case is closed.",
  bad_outcome: "Choose confirmed, explained or no action.",
  reason_required: "Say why, in at least 10 characters.",
  separation_of_duties: "The person who opened a case cannot close it. Ask an owner or director who did not open it.",
  no_findings: "Add at least two notes from the investigator before closing.",
  "23514": "Check the details and try again.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type Finding = { label: Label; rule: string; severity: string; subjectType: string; subjectId: string; detail: string; caseId: string | null };
export type Note = { author: string; body: string; at: string };
export type Case = { label: Label; id: string; rule: string; title: string; state: string; outcome: string | null; closeReason: string | null; openedBy: string; mineOpened: boolean; notes: Note[] };

export async function overview(company: Owner, me: string, canRead: boolean): Promise<{ findings: Finding[]; cases: Case[] }> {
  return withTenant(company.tenant, async (db) => {
    const c = await db.query(
      `select c.id, c.rule, c.subject_id, c.title, c.state, c.outcome, c.close_reason, c.opened_by, i.display_name as opener
         from core.cases c join core.identities i on i.id = c.opened_by order by c.state = 'CLOSED', c.opened_at desc limit 60`, []);
    const n = await db.query(
      `select n.case_id, n.body, n.created_at, i.display_name from core.case_notes n join core.identities i on i.id = n.author order by n.id`, []);
    let findings: Finding[] = [];
    if (canRead) {
      const f = await db.query("select rule, severity, subject_type, subject_id, detail from core.insider_flags($1::uuid,$2::uuid)", [company.tenant, me]);
      findings = f.rows.map((x) => {
        const open = c.rows.find((z) => String(z.rule) === String(x.rule) && String(z.subject_id) === String(x.subject_id) && String(z.state) === "OPEN");
        return { label: labelForRule(String(x.rule)), rule: String(x.rule), severity: String(x.severity), subjectType: String(x.subject_type), subjectId: String(x.subject_id), detail: String(x.detail), caseId: open ? String(open.id) : null };
      });
    }
    return {
      findings,
      // Allegations and notes: audit seats see every case; any other seat sees only the cases it opened itself.
      cases: c.rows.filter((x) => canRead || String(x.opened_by) === me).map((x) => ({
        label: labelForCase({ rule: String(x.rule), state: String(x.state), outcome: x.outcome ? String(x.outcome) : null, noteCount: n.rows.filter((z) => String(z.case_id) === String(x.id)).length }),
        id: String(x.id), rule: String(x.rule), title: String(x.title), state: String(x.state), outcome: x.outcome ? String(x.outcome) : null, closeReason: x.close_reason ? String(x.close_reason) : null,
        openedBy: String(x.opener), mineOpened: String(x.opened_by) === me,
        notes: n.rows.filter((z) => String(z.case_id) === String(x.id)).map((z) => ({ author: String(z.display_name), body: String(z.body), at: new Date(String(z.created_at)).toISOString() })),
      })),
    };
  });
}

type Done = { ok: true } | { error: string };

async function call(company: Owner, sql: string, values: unknown[]): Promise<Done> {
  try {
    await withTenant(company.tenant, async (db) => {
      await db.query(sql, values);
    });
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function openCase(company: Owner, me: string, input: { rule: unknown; subjectType: unknown; subjectId: unknown; title: unknown; note: unknown }): Promise<Done> {
  const rule = text(input.rule, 60);
  const title = text(input.title, 160);
  const note = text(input.note, 600);
  if (!/^[a-z_]{3,60}$/.test(rule)) return { error: "That finding was not recognised." };
  if (!SUBJECTS.includes(String(input.subjectType))) return { error: "That finding was not recognised." };
  if (!UUID.test(String(input.subjectId))) return { error: "That finding was not recognised." };
  if (title.length < 5) return { error: "Write a title of at least 5 characters." };
  if (note.length < 5) return { error: WORDS.note_required };
  return call(company, "select core.open_case($1::uuid,$2::uuid,$3,$4,$5::uuid,$6,$7,$8)", [company.tenant, me, rule, String(input.subjectType), String(input.subjectId), title, note, "investigations-screen"]);
}

export async function addNote(company: Owner, me: string, id: unknown, body: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.case_not_found };
  const note = text(body, 600);
  if (note.length < 5) return { error: WORDS.note_required };
  return call(company, "select core.add_case_note($1::uuid,$2::uuid,$3::uuid,$4,null,$5)", [company.tenant, me, String(id), note, "investigations-screen"]);
}

export async function closeCase(company: Owner, me: string, id: unknown, outcome: unknown, reason: unknown): Promise<Done> {
  if (!UUID.test(String(id))) return { error: WORDS.case_not_found };
  if (!["confirmed", "explained", "no_action"].includes(String(outcome))) return { error: WORDS.bad_outcome };
  const why = text(reason, 300);
  if (why.length < 10) return { error: WORDS.reason_required };
  return call(company, "select core.close_case($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)", [company.tenant, me, String(id), String(outcome), why, "investigations-screen"]);
}
