// The owner's morning view: one read-only call to the database that answers what left today, what waits for a decision, what is red, what the findings say and which projects are near their budget.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

/** Where each waiting kind is decided, and the plain words for it. */
export const WAITING: Record<string, { label: string; href: string }> = {
  payments_to_approve: { label: "Payments to approve", href: "/payables" },
  payments_on_hold: { label: "Payments on hold for your review", href: "/held-payments" },
  orders_to_approve: { label: "Orders to approve", href: "/orders" },
  payroll_runs: { label: "Payroll runs to decide", href: "/payroll" },
  pay_changes: { label: "Pay changes to decide", href: "/payroll" },
  projects_to_approve: { label: "Projects to approve", href: "/projects" },
  budget_changes: { label: "Budget changes to decide", href: "/projects" },
  phases_to_approve: { label: "Project phases to approve", href: "/phases" },
  hires_to_approve: { label: "Hires to approve", href: "/hires" },
  hire_days_to_confirm: { label: "Hire days to confirm", href: "/hires" },
  hire_claims_to_certify: { label: "Hire claims to certify", href: "/hires" },
  crew_sheets_to_approve: { label: "Crew sheets to approve", href: "/crews" },
};

const RED_HREF: Record<string, string> = {
  payment: "/held-payments",
  invoice: "/payables",
  stock: "/stock",
  diesel: "/fuel",
};

export type Waiting = { kind: string; label: string; href: string; count: number; oldestDays: number };
export type ProjectLine = { code: string; name: string; budgetMinor: number; spentMinor: number; heldBackMinor: number; usedPct: number };
export type RedItem = { domain: string; detail: string; amountMinor: number; who: string; at: string; href: string };
export type Morning = {
  asOf: string;
  outTodayMinor: number;
  outTodayCount: number;
  foreignOutToday: number;
  approvedNotSentMinor: number;
  approvedNotSentCount: number;
  waiting: Waiting[];
  red: RedItem[];
  findings: { high: number; medium: number; low: number } | null;
  projects: ProjectLine[];
};
export type Result = { ok: Morning } | { error: string };

const num = (value: unknown) => Number(value ?? 0) || 0;

export function shape(raw: Record<string, unknown>): Morning {
  const waiting = (Array.isArray(raw.waiting) ? raw.waiting : []) as Record<string, unknown>[];
  const projects = (Array.isArray(raw.projects) ? raw.projects : []) as Record<string, unknown>[];
  const red = (Array.isArray(raw.red) ? raw.red : []) as Record<string, unknown>[];
  const f = raw.findings as Record<string, unknown> | null | undefined;
  return {
    asOf: String(raw.as_of ?? ""),
    outTodayMinor: num(raw.out_today_minor),
    outTodayCount: num(raw.out_today_count),
    foreignOutToday: num(raw.foreign_out_today),
    approvedNotSentMinor: num(raw.approved_not_sent_minor),
    approvedNotSentCount: num(raw.approved_not_sent_count),
    waiting: waiting.map((w) => ({ kind: String(w.kind), label: WAITING[String(w.kind)]?.label ?? String(w.kind), href: WAITING[String(w.kind)]?.href ?? "/procurement", count: num(w.count), oldestDays: num(w.oldest_days) })),
    red: red.map((r) => ({
      domain: String(r.domain ?? ""),
      detail: String(r.detail ?? ""),
      amountMinor: num(r.amount_minor),
      who: String(r.who ?? ""),
      at: String(r.at ?? ""),
      href: RED_HREF[String(r.domain)] ?? "/procurement",
    })),
    findings: f ? { high: num(f.high), medium: num(f.medium), low: num(f.low) } : null,
    projects: projects.map((p) => ({ code: String(p.code), name: String(p.name), budgetMinor: num(p.budget), spentMinor: num(p.spent), heldBackMinor: num(p.held_back), usedPct: num(p.used_pct) })),
  };
}

export async function morning(company: Owner, me: string): Promise<Result> {
  try {
    const raw = await withTenant(company.tenant, async (db) => {
      const r = await db.query("select core.morning_view($1::uuid,$2::uuid) as v", [company.tenant, me]);
      return r.rows[0]?.v as Record<string, unknown>;
    });
    return { ok: shape(raw ?? {}) };
  } catch (error) {
    return { error: plainCause(error) === "permission_denied" ? "Your seat does not see the morning view." : "The database did not answer." };
  }
}
