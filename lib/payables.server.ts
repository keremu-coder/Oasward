// Invoices, the three-way match and payments in `core`: submit an invoice with the supplier's document, match it against the order and the goods
// actually received, request payment (risky ones are held for the owner), approve, instruct, record the bank reference, confirm from the bank
// statement, and reconcile. No money moves from here: the bank reference and the bank confirmation are typed from the bank, until a bank connector exists.
// The database enforces every rule and every difference of person. This module checks the input, uses the restricted login, and says why in plain words.
import { recordIfRefused } from "./securityaudit.server";
import { withTenant } from "./core.server";
import { openAccount, sealAccount } from "./accounts.server";
import { railFor, type Instruction, type RailMode } from "./rail";
import { uploadDocument, type Vault } from "./evidence.server";
import { parseNaira } from "./purchasing.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

const WORDS: Record<string, string> = {
  payment_frozen: "Payments are frozen. This payment cannot go ahead until the owner lifts the payment freeze. Nothing was changed.",
  payment_freeze_requires_read_committed: "The payment freeze could not be checked safely for this step, so it was refused. Nothing was changed.",
  permission_denied: "Your seat cannot do this step.",
  separation_of_duties: "A different person must do this step.",
  sender_required: "Say who is sending this payment.",
  order_not_found: "That order was not found.",
  invoice_not_found: "That invoice was not found.",
  invoice_not_matched: "Match the invoice first.",
  invoice_already_matched: "This invoice was already matched.",
  invoice_document_required: "Attach the supplier's invoice as a document.",
  payment_above_order: "Payments would be more than the order.",
  account_changed_since_order: "The supplier's bank account is no longer the verified one. Verify the new account first.",
  hold_not_released: "The owner has not released this payment yet.",
  hold_rejected: "The owner rejected this payment.",
  hold_open: "The owner must decide the hold first.",
  no_exchange_rate: "This is in a foreign currency and there is no confirmed exchange rate from the last 14 days. Finance records one on the Exchange rates screen and another person confirms it.",
  senior_approval_required: "Payments of this size need the owner or a director.",
  payment_not_open: "This payment was already decided.",
  payment_out_of_order: "That step comes at a different point. Check where the payment is.",
  payment_not_confirmed: "The bank has not confirmed this payment correctly.",
  bank_reference_required: "Write the bank's transfer reference (at least 6 characters).",
  reason_required: "Say why, in at least 5 characters.",
  currency_mismatch: "The currency does not match.",
  "23514": "Check the details and try again.",
  "23505": "That invoice number was already used for this supplier.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

export type OrderOption = { id: string; description: string; supplier: string; amountMinor: number; received: number | null };
export type InvoiceRow = {
  id: string; invoiceNo: string; description: string; supplier: string; quantity: number; amountMinor: number; state: string; reasons: string[]; byMe: boolean;
  payment: null | { id: string; state: string; reasons: string[]; amountMinor: number; reference: string | null; requestedByMe: boolean; approvedByMe: boolean; instructedByMe: boolean; resolution: string | null };
};

export async function railOf(company: Owner): Promise<{ mode: RailMode; label: string }> {
  const demo = await withTenant(company.tenant, async (db) => (await db.query("select core.is_demo($1::uuid) as demo", [company.tenant])).rows[0]?.demo === true).catch(() => false);
  const rail = railFor(demo);
  return { mode: rail.mode, label: rail.label };
}

export async function overview(company: Owner, me: string): Promise<{ orders: OrderOption[]; invoices: InvoiceRow[]; rail: { mode: RailMode; label: string } }> {
  const rail = await railOf(company);
  return withTenant(company.tenant, async (db) => {
    const o = await db.query(
      `select p.id, p.amount_minor, r.description, s.name, (select sum(m.quantity) from core.inventory_movements m where m.order_id = p.id) as verified_qty from core.purchase_orders p join core.requisitions r on r.id = p.requisition_id
         join core.suppliers s on s.id = p.supplier_id where p.state in ('APPROVED', 'RECEIVED') and exists (select 1 from core.inventory_movements m where m.order_id = p.id) order by p.created_at desc`, []);
    const i = await db.query(
      `select i.id, i.invoice_no, i.quantity, i.amount_minor, i.state, i.submitted_by, rq.description, s.name, m.reasons,
              y.id as pay_id, y.state as pay_state, y.hold_reasons, y.amount_minor as pay_amount, y.bank_reference, y.requested_by, y.approved_by, y.instructed_by,
              (select q.outcome from core.payment_mismatch_resolutions q where q.payment_id = y.id) as pay_resolution
         from core.invoices i join core.purchase_orders p on p.id = i.order_id join core.requisitions rq on rq.id = p.requisition_id join core.suppliers s on s.id = i.supplier_id
         left join core.invoice_matches m on m.invoice_id = i.id left join core.payments y on y.invoice_id = i.id order by i.created_at desc`, []);
    return {
      orders: o.rows.map((x) => ({ id: String(x.id), description: String(x.description), supplier: String(x.name), amountMinor: Number(x.amount_minor), received: x.verified_qty === null || x.verified_qty === undefined ? null : Number(x.verified_qty) })),
      rail,
      invoices: i.rows.map((x) => ({
        id: String(x.id), invoiceNo: String(x.invoice_no), description: String(x.description), supplier: String(x.name), quantity: Number(x.quantity), amountMinor: Number(x.amount_minor), state: String(x.state),
        reasons: Array.isArray(x.reasons) ? x.reasons.map(String) : [], byMe: String(x.submitted_by) === me,
        payment: x.pay_id ? {
          id: String(x.pay_id), state: String(x.pay_state), reasons: Array.isArray(x.hold_reasons) ? x.hold_reasons.map(String) : [], amountMinor: Number(x.pay_amount),
          reference: x.bank_reference ? String(x.bank_reference) : null, requestedByMe: String(x.requested_by) === me, approvedByMe: String(x.approved_by) === me, instructedByMe: String(x.instructed_by) === me, resolution: x.pay_resolution ? String(x.pay_resolution) : null,
        } : null,
      })),
    };
  });
}

type Done = { ok: true; id?: string; state?: string } | { error: string };

async function call(company: Owner, sql: string, values: unknown[], audit?: { actor: string; type: string; ref: string }): Promise<Done> {
  try {
    const row = await withTenant(company.tenant, async (db) => (await db.query(sql, values)).rows[0]);
    const id = row?.id;
    return id && UUID.test(String(id)) ? { ok: true, id: String(id) } : { ok: true, state: typeof id === "string" ? id : undefined };
  } catch (error) {
    if (audit) await recordIfRefused(company.tenant, audit.actor, { type: audit.type, ref: audit.ref }, error);
    return { error: sayWhy(error) };
  }
}

export type InvoiceInput = { order: unknown; invoiceNo: unknown; quantity: unknown; naira: unknown; accountNo: unknown; name: unknown; mime: unknown; bytes: Buffer };

/** The invoice document is uploaded first (as evidence for that invoice number), then the database records the invoice against it. */
export async function submitInvoice(company: Owner, key: string, me: string, input: InvoiceInput, vault?: Vault): Promise<Done> {
  if (!UUID.test(String(input.order))) return { error: WORDS.order_not_found };
  const invoiceNo = text(input.invoiceNo, 60);
  const quantity = Number(input.quantity);
  const minor = parseNaira(input.naira);
  const accountNo = text(input.accountNo, 20).replace(/\s/g, "");
  if (invoiceNo.length < 1) return { error: "Write the invoice number." };
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) return { error: "Write the invoiced quantity as a whole number." };
  if (minor === null) return { error: "Write the invoiced amount in naira." };
  if (!/^[0-9]{10}$/.test(accountNo)) return { error: "Write the bank account number on the invoice (10 digits)." };
  const uploaded = await uploadDocument(company, key, me, { type: "external_document", subjectType: "invoice", subjectRef: invoiceNo, name: input.name, mime: input.mime, bytes: input.bytes }, vault);
  if ("error" in uploaded) return uploaded;
  return call(company, "select core.submit_invoice($1::uuid,$2::uuid,$3::uuid,$4,$5::int,$6::bigint,$7,$8,$9::uuid,$10) as id",
    [company.tenant, me, String(input.order), invoiceNo, quantity, minor, "NGN", sealAccount(company.tenant, accountNo), uploaded.id, "payables-screen"]);
}

const needInvoice = (id: unknown) => (UUID.test(String(id)) ? null : { error: WORDS.invoice_not_found });
const needPayment = (id: unknown) => (UUID.test(String(id)) ? null : { error: "That payment was not found." });
const why = (reason: unknown) => { const w = text(reason, 300); return w.length >= 5 ? w : null; };

export async function matchInvoice(company: Owner, me: string, id: unknown): Promise<Done> {
  return needInvoice(id) ?? (await call(company, "select core.match_invoice($1::uuid,$2::uuid,$3::uuid,$4) as id", [company.tenant, me, String(id), "payables-screen"], { actor: me, type: "payment", ref: String(id) }));
}

export async function requestPayment(company: Owner, me: string, id: unknown): Promise<Done> {
  const bad = needInvoice(id);
  if (bad) return bad;
  try {
    const result = await withTenant(company.tenant, async (db) => (await db.query("select core.request_payment($1::uuid,$2::uuid,$3::uuid,$4) as result", [company.tenant, me, String(id), "payables-screen"])).rows[0]?.result as { state?: string } | undefined);
    return { ok: true, state: result?.state };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function approvePayment(company: Owner, me: string, id: unknown, reason: unknown): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  const w = why(reason);
  if (!w) return { error: WORDS.reason_required };
  return call(company, "select core.approve_payment($1::uuid,$2::uuid,$3::uuid,$4,$5) as id", [company.tenant, me, String(id), w, "payables-screen"], { actor: me, type: "payment", ref: String(id) });
}

export async function rejectPayment(company: Owner, me: string, id: unknown, reason: unknown): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  const w = why(reason);
  if (!w) return { error: WORDS.reason_required };
  return call(company, "select core.reject_payment($1::uuid,$2::uuid,$3::uuid,$4,$5) as id", [company.tenant, me, String(id), w, "payables-screen"]);
}

export async function instructPayment(company: Owner, me: string, id: unknown): Promise<Done> {
  return needPayment(id) ?? (await call(company, "select core.instruct_payment($1::uuid,$2::uuid,$3::uuid,$4) as id", [company.tenant, me, String(id), "payables-screen"]));
}

/** The bank step is recorded by the system identity, so the database cannot see who pressed the button. This check can: the person who requested or approved a payment may not send it or record its bank reference. */
export async function senderMayAct(company: Owner, me: string, id: unknown): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  try {
    const row = await withTenant(company.tenant, async (db) => (await db.query("select requested_by, approved_by from core.payments where id = $1::uuid", [String(id)])).rows[0]);
    if (!row) return { error: "That payment is not in this company's books." };
    if (String(row.requested_by) === me || String(row.approved_by) === me) return { error: "You requested or approved this payment, so someone else must send it." };
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/**
 * Recorded by the company's `system` identity, because only that identity may record a bank submission. The human sender goes with it, so the
 * database can refuse the requester and the approver and can name the sender in the audit line. Before migration 053 is applied the database has
 * only the older form, which cannot see the sender; the route's own check (senderMayAct) is then the only fence, and that is the only case in which we fall back.
 */
export async function recordBankReference(company: Owner, system: string, id: unknown, reference: unknown, sender?: string): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  const ref = text(reference, 60);
  if (ref.length < 6) return { error: WORDS.bank_reference_required };
  if (!sender) return call(company, "select core.submit_payment_to_bank($1::uuid,$2::uuid,$3::uuid,$4,$5) as id", [company.tenant, system, String(id), ref, "payables-screen"], { actor: system, type: "payment", ref: String(id) });
  try {
    await withTenant(company.tenant, async (db) => { await db.query("select core.submit_payment_to_bank($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::uuid) as id", [company.tenant, system, String(id), ref, "payables-screen", sender]); });
    return { ok: true };
  } catch (error) {
    if ((error as { code?: string })?.code === "42883") return call(company, "select core.submit_payment_to_bank($1::uuid,$2::uuid,$3::uuid,$4,$5) as id", [company.tenant, system, String(id), ref, "payables-screen"], { actor: sender, type: "payment", ref: String(id) });
    await recordIfRefused(company.tenant, sender, { type: "payment", ref: String(id) }, error);
    return { error: sayWhy(error) };
  }
}

export async function confirmPayment(company: Owner, me: string, id: unknown, input: { naira: unknown; accountNo: unknown }): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  const minor = parseNaira(input.naira);
  const accountNo = text(input.accountNo, 20).replace(/\s/g, "");
  if (minor === null) return { error: "Write the amount the bank statement shows, in naira." };
  if (!/^[0-9]{10}$/.test(accountNo)) return { error: "Write the account number the bank statement shows (10 digits)." };
  try {
    const state = await withTenant(company.tenant, async (db) => String((await db.query("select core.confirm_payment($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5,$6) as id", [company.tenant, me, String(id), minor, sealAccount(company.tenant, accountNo), "payables-screen"])).rows[0]?.id));
    return { ok: true, state };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export async function reconcilePayment(company: Owner, me: string, id: unknown): Promise<Done> {
  return needPayment(id) ?? (await call(company, "select core.reconcile_payment($1::uuid,$2::uuid,$3::uuid,$4) as id", [company.tenant, me, String(id), "payables-screen"]));
}

async function instructionFor(company: Owner, id: string, want: "INSTRUCTED" | "SUBMITTED"): Promise<{ instruction: Instruction; reference: string | null } | { error: string }> {
  try {
    return await withTenant(company.tenant, async (db) => {
      const row = (await db.query("select state, amount_minor, currency, account_no, bank_name, account_name, bank_reference from core.payments where id = $1::uuid", [id])).rows[0];
      if (!row) return { error: "That payment was not found." };
      if (row.state !== want) return { error: WORDS.payment_out_of_order };
      return {
        instruction: { tenant: company.tenant, payment: id, amountMinor: Number(row.amount_minor), currency: String(row.currency), account: openAccount(company.tenant, String(row.account_no)), bank: String(row.bank_name ?? ""), accountName: String(row.account_name ?? "") },
        reference: row.bank_reference ? String(row.bank_reference) : null,
      };
    });
  } catch {
    return { error: "That did not work. Nothing was changed." };
  }
}

/** Sends an instructed payment through the company's rail and records the reference the rail returns. A real company with no bank connected is told so. */
export async function sendThroughRail(company: Owner, system: string, id: unknown, sender?: string): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  const found = await instructionFor(company, String(id), "INSTRUCTED");
  if ("error" in found) return found;
  const { mode } = await railOf(company);
  const rail = railFor(mode === "simulated");
  if (mode === "live") {
    if (!sender) return { error: "A signed-in sender is required before contacting the bank." };
    try {
      const reserved = await withTenant(company.tenant, async (db) => (await db.query("select core.claim_bank_dispatch($1::uuid,$2::uuid,$3::uuid,$4::uuid) as claimed", [company.tenant, system, String(id), sender])).rows[0]?.claimed === true);
      if (!reserved) return { error: "A transfer was already attempted. Check its outcome with the bank; automatic resend is blocked." };
    } catch (error) {
      // Frozen (or refused for another deliberate reason): say so, and keep a record. Either way nothing was sent to the bank.
      await recordIfRefused(company.tenant, sender, { type: "payment", ref: String(id) }, error);
      if (plainCause(error) === "payment_frozen") return { error: WORDS.payment_frozen };
      return { error: "The transfer could not be reserved safely. This request did not contact the bank." };
    }
  }
  const sent = await rail.send(found.instruction).catch(() => ({ error: "The transfer outcome is unknown." }));
  if ("error" in sent) return mode === "live" ? { error: "The transfer outcome is unknown and may have been accepted. Check the bank before another payment; automatic resend is blocked." } : sent;
  const saved = await recordBankReference(company, system, id, sent.reference, sender);
  if ("error" in saved && mode === "live") return { error: `The bank returned reference ${sent.reference}, but Oasward could not save it. Check that transfer with the bank; do not pay again.` };
  return saved;
}

/** Confirms a sent payment from the rail's own figures, not typed ones. The person confirming must still be a different person from the sender. */
export async function confirmFromRail(company: Owner, me: string, id: unknown): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  const found = await instructionFor(company, String(id), "SUBMITTED");
  if ("error" in found) return found;
  if (!found.reference) return { error: "This payment has no bank reference yet." };
  const { mode } = await railOf(company);
  const settled = await railFor(mode === "simulated").settled(found.reference, found.instruction);
  if ("error" in settled) return settled;
  try {
    const state = await withTenant(company.tenant, async (db) => String((await db.query("select core.confirm_payment($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5,$6) as id", [company.tenant, me, String(id), settled.amountMinor, sealAccount(company.tenant, settled.account), "payables-screen"])).rows[0]?.id));
    return { ok: true, state };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

export const MISMATCH_OUTCOMES = ["statement_misread", "bank_corrected", "money_returned", "loss_recorded", "other_explained"] as const;

// The owner writes down what was found about a payment whose bank confirmation did not match. This never changes the payment's state and never marks it paid.
export async function resolveMismatch(company: Owner, me: string, id: unknown, input: { outcome: unknown; note: unknown }): Promise<Done> {
  const bad = needPayment(id);
  if (bad) return bad;
  const outcome = typeof input.outcome === "string" ? input.outcome : "";
  if (!(MISMATCH_OUTCOMES as readonly string[]).includes(outcome)) return { error: "Choose what was found." };
  const note = text(input.note, 600);
  if (note.length < 20) return { error: "Write what was found and what was done, in at least 20 characters." };
  return call(company, "select core.resolve_mismatch($1::uuid,$2::uuid,$3::uuid,$4,$5) as id", [company.tenant, me, String(id), outcome, note]);
}
