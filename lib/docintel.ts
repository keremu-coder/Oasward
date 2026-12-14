// Document intelligence, first layer: read the text of an invoice or bank letter that has ALREADY been stored and scanned clean, pull out the fields a
// person would check, and compare them with what the system recorded. Pure functions: no network, no database, no AI service, no file access.
//
// Rules this module keeps:
//  * Every field carries where in the text it came from (a snippet and a position), so a person can see it.
//  * Nothing here confirms, approves or accuses. Findings are questions with both values shown. `needsHuman` is always true.
//  * A field that is unclear is reported as low confidence or missing, never guessed.
//  * Text is data. Instructions written inside a document are never followed, and the text is never sent anywhere from here.

export type Confidence = "high" | "low";
export type Field = { value: string; confidence: Confidence; source: { snippet: string; at: number } };
export type Extracted = { invoiceNo?: Field; amountMinor?: Field; accountNo?: Field; date?: Field; bank?: Field; payee?: Field };

const MAX_TEXT = 200_000;
const clip = (text: string, at: number, len: number) => text.slice(Math.max(0, at - 20), Math.min(text.length, at + len + 20)).replace(/\s+/g, " ").trim();

/** Naira amount as kobo (minor units), from "NGN 1,250,000.50", "₦1,250,000", "N1250000" etc. Null when it is not a clean amount. */
export function nairaToMinor(raw: string): number | null {
  const m = /^\s*(?:NGN|₦|N)?\s*([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)(?:\.([0-9]{1,2}))?\s*$/i.exec(raw);
  if (!m) return null;
  const whole = Number(m[1].replace(/,/g, ""));
  const kobo = Number((m[2] ?? "0").padEnd(2, "0"));
  const out = whole * 100 + kobo;
  return Number.isSafeInteger(out) ? out : null;
}

function first(text: string, pattern: RegExp): { match: RegExpExecArray; count: number } | null {
  const all = [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g"))];
  return all.length ? { match: all[0] as RegExpExecArray, count: all.length } : null;
}

export function extractFields(input: string): Extracted {
  const text = input.slice(0, MAX_TEXT);
  const out: Extracted = {};

  const inv = first(text, /\b(?:invoice|inv)\s*(?:no\.?|number|#|:)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-\/]{2,29})/i);
  if (inv) out.invoiceNo = { value: inv.match[1], confidence: inv.count === 1 ? "high" : "low", source: { snippet: clip(text, inv.match.index, inv.match[0].length), at: inv.match.index } };

  // A total, not any number: look for a labelled total first. Several different totals make it low confidence.
  const totals = [...text.matchAll(/\b(?:grand\s+total|total\s+(?:due|amount|payable)?|amount\s+due|balance\s+due)\s*[:\-]?\s*((?:NGN|₦|N)?\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi)];
  const parsed = totals.map((t) => ({ t, minor: nairaToMinor(t[1]) })).filter((x) => x.minor !== null);
  if (parsed.length) {
    const distinct = new Set(parsed.map((x) => x.minor));
    const pick = parsed[parsed.length - 1];
    out.amountMinor = { value: String(pick.minor), confidence: distinct.size === 1 ? "high" : "low", source: { snippet: clip(text, pick.t.index, pick.t[0].length), at: pick.t.index } };
  }

  // Account: a 10-digit Nigerian account number written next to an account word. Several different ones is low confidence (a changed account is exactly what to look at).
  const accts = [...text.matchAll(/\b(?:account\s*(?:no\.?|number|num)|acct\.?\s*(?:no\.?)?|a\/c(?:\s*no\.?)?)\s*[:\-]?\s*((?:\d[\s\-]?){10})\b/gi)];
  if (accts.length) {
    const digits = accts.map((m) => m[1].replace(/\D/g, ""));
    const a = accts[accts.length - 1];
    out.accountNo = { value: digits[digits.length - 1], confidence: new Set(digits).size === 1 ? "high" : "low", source: { snippet: clip(text, a.index, a[0].length), at: a.index } };
  }

  const bank = first(text, /\bbank\s*[:\-]\s*([A-Za-z][A-Za-z &.\-]{2,40})/i);
  if (bank) out.bank = { value: bank.match[1].trim(), confidence: bank.count === 1 ? "high" : "low", source: { snippet: clip(text, bank.match.index, bank.match[0].length), at: bank.match.index } };

  const payee = first(text, /\b(?:account\s*name|beneficiary|payee)\s*[:\-]\s*([A-Za-z0-9][A-Za-z0-9 &.,'\-]{2,60})/i);
  if (payee) out.payee = { value: payee.match[1].trim().replace(/[,.]$/, ""), confidence: payee.count === 1 ? "high" : "low", source: { snippet: clip(text, payee.match.index, payee.match[0].length), at: payee.match.index } };

  const date = first(text, /\b(?:invoice\s*)?date\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/i);
  if (date) out.date = { value: date.match[1], confidence: date.count === 1 ? "high" : "low", source: { snippet: clip(text, date.match.index, date.match[0].length), at: date.match.index } };

  return out;
}

export type Recorded = { invoiceNo?: string; amountMinor?: number; accountNo?: string; supplierName?: string };
export type Finding = {
  code: "invoice_no_differs" | "amount_differs" | "account_differs" | "payee_differs" | "field_unclear" | "field_missing";
  field: string;
  said: string | null;      // what the document says
  recorded: string | null;  // what the system holds
  source: { snippet: string; at: number } | null;
  question: string;         // phrased as a question to a person
  needsHuman: true;
};

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s: string) => new Set(s.toLowerCase().replace(/\b(ltd|limited|nig|nigeria|plc|co|company|enterprises|enterprise)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean));

/** True when two business names are the same once company suffixes and punctuation are ignored. A near name is NOT treated as the same. */
export function samePayee(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  return x.size > 0 && x.size === y.size && [...x].every((w) => y.has(w));
}

export function compareWithRecord(found: Extracted, recorded: Recorded): Finding[] {
  const out: Finding[] = [];
  const need: Array<[keyof Extracted, string, boolean]> = [["invoiceNo", "invoice number", recorded.invoiceNo !== undefined], ["amountMinor", "total", recorded.amountMinor !== undefined], ["accountNo", "account number", recorded.accountNo !== undefined]];
  for (const [name, label, wanted] of need) {
    const f = found[name];
    if (!f && wanted) out.push({ code: "field_missing", field: name, said: null, recorded: null, source: null, question: `The ${label} could not be found in the document. Can someone read it by eye?`, needsHuman: true });
    else if (f && f.confidence === "low") out.push({ code: "field_unclear", field: name, said: f.value, recorded: null, source: f.source, question: `The document shows more than one ${label}, or it is unclear. Which is the right one?`, needsHuman: true });
  }
  const f = found;
  if (f.invoiceNo && recorded.invoiceNo !== undefined && key(f.invoiceNo.value) !== key(recorded.invoiceNo))
    out.push({ code: "invoice_no_differs", field: "invoiceNo", said: f.invoiceNo.value, recorded: recorded.invoiceNo, source: f.invoiceNo.source, question: "The invoice number on the document is not the one entered. Which is right?", needsHuman: true });
  if (f.amountMinor && recorded.amountMinor !== undefined && Number(f.amountMinor.value) !== recorded.amountMinor)
    out.push({ code: "amount_differs", field: "amountMinor", said: f.amountMinor.value, recorded: String(recorded.amountMinor), source: f.amountMinor.source, question: "The total on the document is not the amount entered (amounts in kobo). Which is right?", needsHuman: true });
  if (f.accountNo && recorded.accountNo !== undefined && f.accountNo.value !== recorded.accountNo.replace(/\D/g, ""))
    out.push({ code: "account_differs", field: "accountNo", said: f.accountNo.value, recorded: recorded.accountNo, source: f.accountNo.source, question: "The account number on the document is not the verified account for this supplier. Has the supplier told you in person that it changed?", needsHuman: true });
  if (f.payee && recorded.supplierName && !samePayee(f.payee.value, recorded.supplierName))
    out.push({ code: "payee_differs", field: "payee", said: f.payee.value, recorded: recorded.supplierName, source: f.payee.source, question: "The account name on the document is not the supplier's name. Is this the right payee?", needsHuman: true });
  return out;
}
