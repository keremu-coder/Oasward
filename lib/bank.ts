import type { Flag, Payment, Vendor } from "./ledger";

/** A line someone pasted from a statement. It is not a feed from a bank. */
export type BankLine = {
  id: string;
  date: string;
  amount: number;
  direction: "out" | "in" | "open";
  account: string;
  narration: string;
  reference: string;
  seq: number;
  currency?: PayCurrency;
  /** The balance after this line, when the statement has one. Whole units. */
  balance?: number;
};

/** One order from the list the company already keeps. Exact number, exact naira. */
export type OrderLine = {
  id: string;
  po: string;
  amount: number;
  account: string;
};

export type BankMatch = { lineId: string; billId: string };

export type CashPicture = {
  brought: boolean;
  outNaira: number;
  outCount: number;
  inNaira: number;
  seenNaira: number;
  seenCount: number;
  leftWithoutBookNaira: number;
  leftWithoutBookCount: number;
  leftAfterNoNaira: number;
  leftAfterNoCount: number;
  releasedNotSeenNaira: number;
  releasedNotSeenCount: number;
  untiedNaira: number;
  untiedCount: number;
  unresolvedNaira: number;
  unresolvedCount: number;
  /** A line that does not say whether the money left. */
  openNaira: number;
  openCount: number;
  /** True only when every line has a balance and each one follows the line before it. */
  proved: boolean;
  matches: BankMatch[];
  unseen: BankLine[];
  afterNo: BankMatch[];
  notSeen: { id: string; amount: number }[];
  untied: BankLine[];
  unresolved: BankLine[];
  byAccount: { account: string; outNaira: number; unseenNaira: number }[];
};

const WINDOW_DAYS = 21;
const MAX_PASTE = 2000;
const MAX_HELD = 5000;

function ten(value: string | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 10 ? digits : "";
}

export function accountKey(value: string | undefined): string {
  const compact = (value ?? "").replace(/\s+/g, "").toUpperCase();
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return compact;
  if (/^\d{8,34}$/.test(compact)) return compact;
  return "";
}

export function accountFits(value: string | undefined): boolean {
  return accountKey(value).length > 0;
}

export function billMoney(payment: { currency?: string }, book?: string): PayCurrency {
  return payment.currency ? payCurrency(payment.currency) : payCurrency(book);
}

export function lineMoney(line: { currency?: string }): PayCurrency {
  return line.currency ? payCurrency(line.currency) : "NGN";
}

function cellCurrency(value: string): PayCurrency | null | undefined {
  const code = value.trim().toUpperCase();
  if (!code) return undefined;
  return (PAY_CURRENCIES as readonly string[]).includes(code) ? (code as PayCurrency) : null;
}

export function sealFor<T extends { currency: PayCurrency }>(
  ledger: { issued?: T; seals?: Partial<Record<PayCurrency, T>> },
  currency: PayCurrency,
): T | undefined {
  return ledger.seals?.[currency] ?? (ledger.issued?.currency === currency ? ledger.issued : undefined);
}

function realDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const time = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(time)) return false;
  return new Date(time).toISOString().slice(0, 10) === iso;
}

function daysApart(a: string, b: string): number | null {
  if (!realDate(a) || !realDate(b)) return null;
  const left = Date.parse(`${a}T00:00:00Z`);
  const right = Date.parse(`${b}T00:00:00Z`);
  return Math.abs(left - right) / 86400000;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

export function parseDate(raw: string): string | null {
  const text = raw.trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match) {
    const iso = `${match[1]}-${match[2]}-${match[3]}`;
    return realDate(iso) ? iso : null;
  }
  match = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/.exec(text);
  if (match) {
    const iso = `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
    return realDate(iso) ? iso : null;
  }
  match = /^(\d{1,2})[/. -]([A-Za-z]{3})[/. -](\d{4})$/.exec(text);
  if (match) {
    const month = MONTHS[match[2].toLowerCase()];
    if (!month) return null;
    const iso = `${match[3]}-${month}-${match[1].padStart(2, "0")}`;
    return realDate(iso) ? iso : null;
  }
  return null;
}

/** Whole naira only. Kobo is refused, not rounded into a match. */
export function parseNaira(raw: string): number | null {
  let text = raw.trim().replace(/₦/g, "").replace(/ngn/gi, "").replace(/\s/g, "");
  if (!text || text === "-" || text === "—") return null;
  if (text.startsWith("(") && text.endsWith(")")) text = text.slice(1, -1);
  if (text.startsWith("-")) text = text.slice(1);
  text = text.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  if (frac && !/^0+$/.test(frac)) return null;
  const amount = Number(whole);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000_000) return null;
  return amount;
}

function parseBalance(raw: string): number | null {
  const text = raw.trim();
  if (!text || text === "-" || text === "—") return null;
  if (text === "0" || text === "0.00" || text === "0.0") return 0;
  const negative = text.startsWith("-") || (text.startsWith("(") && text.endsWith(")"));
  const amount = parseNaira(text);
  if (amount === null) return null;
  return negative ? -amount : amount;
}

/** Each balance is the one before it, plus money in, minus money out. A gap is a missing line. */
export function balancesFollow(lines: BankLine[]): boolean {
  if (lines.length === 0 || lines.some((line) => typeof line.balance !== "number")) return false;
  const ordered = [...lines].sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const line = ordered[index];
    if (line.direction === "open" || previous.direction === "open") return false;
    const delta = line.direction === "in" ? line.amount : -line.amount;
    if ((previous.balance as number) + delta !== line.balance) return false;
  }
  return true;
}

function chainError(lines: BankLine[]): string | null {
  if (lines.length === 0 || lines.every((line) => line.balance === undefined)) return null;
  if (lines.some((line) => line.balance === undefined)) return "One line has a balance and another does not. The statement was not saved.";
  if (!balancesFollow(lines)) return "A line does not follow the balance above it. A missing line was not saved.";
  return null;
}

function hash(body: string): string {
  let value = 2166136261;
  for (let i = 0; i < body.length; i += 1) {
    value ^= body.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(16).padStart(8, "0");
}

function stampBank(line: Omit<BankLine, "id">): BankLine {
  const parts = [line.date, String(line.amount), line.direction, line.account, line.reference, line.narration];
  if (line.seq > 1) parts.push(String(line.seq));
  if (line.currency && line.currency !== "NGN") parts.push(line.currency);
  return { ...line, id: `bnk-${hash(parts.join("|"))}` };
}

function stampOrder(line: Omit<OrderLine, "id">): OrderLine {
  const body = [line.po.toLowerCase(), String(line.amount), line.account].join("|");
  return { ...line, id: `ord-${hash(body)}` };
}

function splitRow(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else quoted = false;
      } else current += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      cells.push(current.trim());
      current = "";
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

function delimiterOf(header: string): string {
  const tabs = header.split("\t").length;
  const semis = header.split(";").length;
  const commas = header.split(",").length;
  if (tabs >= semis && tabs >= commas && tabs > 1) return "\t";
  if (semis > commas) return ";";
  return ",";
}

function headerKey(cell: string): string {
  return cell.toLowerCase().replace(/[^a-z]/g, "");
}

function column(keys: string[], names: string[]): number {
  return keys.findIndex((key) => names.includes(key));
}

function looksLikeHeader(line: string): boolean {
  return /date/i.test(line) && parseDate(splitRow(line, delimiterOf(line))[0] ?? "") === null;
}

export function parseStatement(text: string): { ok: BankLine[] } | { error: string } {
  const rows = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (rows.length === 0) return { error: "The statement is empty." };
  if (rows.length > MAX_PASTE) return { error: "Bring in at most 2,000 lines at a time." };
  if (looksLikeHeader(rows[0])) return parseCsv(rows);
  return parsePlain(rows);
}

function parsePlain(rows: string[]): { ok: BankLine[] } | { error: string } {
  const lines: BankLine[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    const cells = splitRow(rows[index], delimiterOf(rows[index]));
    const date = parseDate(cells[0] ?? "");
    if (!date) return { error: `Row ${index + 1} has no date this book can read.` };
    const amount = parseNaira(cells[1] ?? "");
    if (amount === null) return { error: `Row ${index + 1} is not a whole naira amount. It was not rounded, and it was not saved.` };
    const word = (cells[2] ?? "").toLowerCase();
    const direction = word === "out" || word === "dr" || word === "debit" ? "out" : word === "in" || word === "cr" || word === "credit" ? "in" : null;
    if (!direction) return { error: `Row ${index + 1} must say out or in. A bare amount is not called a debit.` };
    const account = accountKey(cells[3] ?? "");
    if ((cells[3] ?? "").trim() && !account) return { error: `Row ${index + 1} has an account this file cannot carry unchanged.` };
    const narration = (cells[4] ?? "").slice(0, 180);
    const reference = (cells[5] ?? "").slice(0, 40);
    const currency = cellCurrency(cells[6] ?? "");
    if (currency === null) return { error: `Row ${index + 1} names a currency this book does not use. Nothing was converted.` };
    const body = [date, String(amount), direction, account, reference, narration, currency ?? ""].join("|");
    const seq = lines.filter((item) => [item.date, String(item.amount), item.direction, item.account, item.reference, item.narration, item.currency ?? ""].join("|") === body).length + 1;
    const line = stampBank({ date, amount, direction, account, narration, reference, seq, ...(currency ? { currency } : {}) });
    if (seen.has(line.id)) return { error: "Two lines on this statement collapsed into one. They were not saved." };
    seen.add(line.id);
    lines.push(line);
  }
  return { ok: lines };
}

function parseCsv(rows: string[]): { ok: BankLine[] } | { error: string } {
  const delimiter = delimiterOf(rows[0]);
  const keys = splitRow(rows[0], delimiter).map(headerKey);
  const dateAt = column(keys, ["date", "valuedate", "trandate", "posteddate", "txndate", "transactiondate"]);
  const debitAt = column(keys, ["debit", "withdrawal", "dr", "moneyout", "debitamount"]);
  const creditAt = column(keys, ["credit", "deposit", "cr", "moneyin", "creditamount"]);
  const amountAt = column(keys, ["amount", "value", "sum"]);
  const typeAt = column(keys, ["type", "drcr", "direction"]);
  const narrationAt = column(keys, ["narration", "description", "details", "particulars", "remark", "remarks"]);
  const referenceAt = column(keys, ["reference", "ref", "txnref", "transactionref"]);
  const accountAt = column(keys, ["account", "accountnumber", "accountno", "nuban", "iban"]);
  const currencyAt = column(keys, ["currency", "ccy", "cur"]);
  const balanceAt = column(keys, ["balance", "runningbalance", "closingbalance", "bal"]);
  if (dateAt < 0 || (debitAt < 0 && creditAt < 0 && amountAt < 0)) {
    return { error: "The statement needs a date, and a debit, a credit, or an amount." };
  }
  const lines: BankLine[] = [];
  const seen = new Set<string>();
  for (let index = 1; index < rows.length; index += 1) {
    const cells = splitRow(rows[index], delimiter);
    if (cells.every((cell) => cell === "")) continue;
    const date = parseDate(cells[dateAt] ?? "");
    if (!date) return { error: `Row ${index + 1} has no date this book can read.` };
    let direction: BankLine["direction"] = "open";
    let amount: number | null = null;
    if (debitAt >= 0 || creditAt >= 0) {
      const debitRaw = debitAt >= 0 ? (cells[debitAt] ?? "").trim() : "";
      const creditRaw = creditAt >= 0 ? (cells[creditAt] ?? "").trim() : "";
      const debit = debitRaw && debitRaw !== "-" && debitRaw !== "0" && debitRaw !== "0.00" ? parseNaira(debitRaw) : null;
      const credit = creditRaw && creditRaw !== "-" && creditRaw !== "0" && creditRaw !== "0.00" ? parseNaira(creditRaw) : null;
      if ((debitRaw && debitRaw !== "-" && debitRaw !== "0" && debitRaw !== "0.00" && debit === null) || (creditRaw && creditRaw !== "-" && creditRaw !== "0" && creditRaw !== "0.00" && credit === null)) {
        return { error: `Row ${index + 1} is not a whole naira amount. It was not rounded, and it was not saved.` };
      }
      if (debit && credit) return { error: `Row ${index + 1} has both a debit and a credit. It was not saved.` };
      if (debit) {
        direction = "out";
        amount = debit;
      } else if (credit) {
        direction = "in";
        amount = credit;
      } else return { error: `Row ${index + 1} has no amount.` };
    } else {
      const raw = cells[amountAt] ?? "";
      amount = parseNaira(raw);
      if (amount === null) return { error: `Row ${index + 1} is not a whole naira amount. It was not rounded, and it was not saved.` };
      const kind = (typeAt >= 0 ? cells[typeAt] : "").toLowerCase();
      if (kind === "dr" || kind === "debit" || kind === "out" || raw.trim().startsWith("(") || raw.trim().startsWith("-")) direction = "out";
      else if (kind === "cr" || kind === "credit" || kind === "in") direction = "in";
      else direction = "open";
    }
    const account = accountAt >= 0 ? accountKey(cells[accountAt] ?? "") : "";
    if (accountAt >= 0 && (cells[accountAt] ?? "").trim() && !account) {
      return { error: `Row ${index + 1} has an account this file cannot carry unchanged.` };
    }
    const named = currencyAt >= 0 ? cellCurrency(cells[currencyAt] ?? "") : undefined;
    if (named === null) return { error: `Row ${index + 1} names a currency this book does not use. Nothing was converted.` };
    const narration = (narrationAt >= 0 ? cells[narrationAt] : "").slice(0, 180);
    const reference = (referenceAt >= 0 ? cells[referenceAt] : "").slice(0, 40);
    const balance = balanceAt >= 0 ? parseBalance(cells[balanceAt] ?? "") : undefined;
    if (balanceAt >= 0 && balance === null) return { error: `Row ${index + 1} has a balance this book cannot use. It was not rounded, and it was not saved.` };
    const body = [date, String(amount), direction, account, reference, narration, named ?? ""].join("|");
    const seq = lines.filter((item) => [item.date, String(item.amount), item.direction, item.account, item.reference, item.narration, item.currency ?? ""].join("|") === body).length + 1;
    const line = stampBank({ date, amount, direction, account, narration, reference, seq, ...(named ? { currency: named } : {}), ...(typeof balance === "number" ? { balance } : {}) });
    if (seen.has(line.id)) return { error: "Two lines on this statement collapsed into one. They were not saved." };
    seen.add(line.id);
    lines.push(line);
  }
  if (lines.length === 0) return { error: "The statement has no lines." };
  const broken = chainError(lines);
  if (broken) return { error: broken };
  return { ok: lines };
}

export function parseOrders(text: string): { ok: OrderLine[] } | { error: string } {
  const rows = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (rows.length === 0) return { error: "The order list is empty." };
  if (rows.length > MAX_PASTE) return { error: "Bring in at most 2,000 orders at a time." };
  const delimiter = delimiterOf(rows[0]);
  const keys = splitRow(rows[0], delimiter).map(headerKey);
  const headed = keys.some((key) => key === "po" || key === "ordernumber" || key === "order");
  const poAt = headed ? column(keys, ["po", "ordernumber", "order", "ponumber"]) : 0;
  const amountAt = headed ? column(keys, ["amount", "value", "naira"]) : 1;
  const accountAt = headed ? column(keys, ["account", "accountnumber", "nuban"]) : 2;
  if (poAt < 0 || amountAt < 0) return { error: "The order list needs an order number and an amount." };
  const start = headed ? 1 : 0;
  const lines: OrderLine[] = [];
  const seen = new Set<string>();
  const numbers = new Map<string, number>();
  for (let index = start; index < rows.length; index += 1) {
    const cells = splitRow(rows[index], delimiter);
    const po = (cells[poAt] ?? "").trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$/.test(po)) return { error: `Row ${index + 1} has an order number this book will not use.` };
    const amount = parseNaira(cells[amountAt] ?? "");
    if (amount === null) return { error: `Row ${index + 1} is not a whole naira amount. It was not saved.` };
    const account = accountAt >= 0 ? ten(cells[accountAt] ?? "") : "";
    if (accountAt >= 0 && (cells[accountAt] ?? "").replace(/\D/g, "").length > 0 && !account) {
      return { error: `Row ${index + 1} has an account that is not 10 digits.` };
    }
    const key = po.toLowerCase();
    const prior = numbers.get(key);
    if (prior !== undefined && prior !== amount) return { error: `${po} is on this list twice with two amounts. It was not saved.` };
    numbers.set(key, amount);
    const line = stampOrder({ po, amount, account });
    if (seen.has(line.id)) continue;
    seen.add(line.id);
    lines.push(line);
  }
  if (lines.length === 0) return { error: "The order list has no orders." };
  return { ok: lines };
}

export function cleanBankLines(value: unknown): { ok: BankLine[] } | { error: string } {
  if (!Array.isArray(value)) return { error: "The bank statement is not a list." };
  if (value.length > MAX_HELD) return { error: "This book holds at most 5,000 bank lines." };
  const lines: BankLine[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") return { error: "A bank line is incomplete." };
    const row = item as Partial<BankLine>;
    const date = typeof row.date === "string" ? row.date : "";
    if (!realDate(date)) return { error: "A bank line has a date this book cannot use." };
    if (!Number.isInteger(row.amount) || (row.amount as number) < 0 || (row.amount as number) > 1_000_000_000_000) {
      return { error: "A bank line has an amount this book cannot use." };
    }
    if (row.direction !== "out" && row.direction !== "in" && row.direction !== "open") return { error: "A bank line has no direction." };
    const account = ten(typeof row.account === "string" ? row.account : "");
    if (typeof row.account === "string" && row.account.replace(/\D/g, "").length > 0 && !account) {
      return { error: "A bank line has an account that is not 10 digits." };
    }
    if (row.direction !== "open" && row.amount === 0) return { error: "A bank line has no amount." };
    const currency = typeof row.currency === "string" ? cellCurrency(row.currency) : undefined;
    if (currency === null) return { error: "A bank line names a currency this book does not use." };
    const seq = Number.isInteger(row.seq) && (row.seq as number) > 0 && (row.seq as number) < 1000 ? (row.seq as number) : 1;
    const balance = typeof row.balance === "number" && Number.isInteger(row.balance) && Math.abs(row.balance) <= 1_000_000_000_000 ? row.balance : undefined;
    if (row.balance !== undefined && balance === undefined) return { error: "A bank line has a balance this book cannot use." };
    const line = stampBank({
      date,
      amount: row.amount as number,
      direction: row.direction,
      account,
      narration: typeof row.narration === "string" ? row.narration.trim().slice(0, 180) : "",
      reference: typeof row.reference === "string" ? row.reference.trim().slice(0, 40) : "",
      seq,
      ...(currency ? { currency } : {}),
      ...(balance !== undefined ? { balance } : {}),
    });
    if (seen.has(line.id)) continue;
    seen.add(line.id);
    lines.push(line);
  }
  const broken = chainError(lines);
  if (broken) return { error: broken };
  return { ok: lines };
}

export function cleanOrders(value: unknown): { ok: OrderLine[] } | { error: string } {
  if (!Array.isArray(value)) return { error: "The order list is not a list." };
  if (value.length > MAX_HELD) return { error: "This book holds at most 5,000 orders." };
  const lines: OrderLine[] = [];
  const seen = new Set<string>();
  const numbers = new Map<string, number>();
  for (const item of value) {
    if (!item || typeof item !== "object") return { error: "An order is incomplete." };
    const row = item as Partial<OrderLine>;
    const po = typeof row.po === "string" ? row.po.trim() : "";
    if (!/^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$/.test(po)) return { error: "An order number on this list cannot be used." };
    if (!Number.isInteger(row.amount) || (row.amount as number) <= 0 || (row.amount as number) > 1_000_000_000_000) {
      return { error: "An order has an amount this book cannot use." };
    }
    const account = ten(typeof row.account === "string" ? row.account : "");
    const key = po.toLowerCase();
    const prior = numbers.get(key);
    if (prior !== undefined && prior !== row.amount) return { error: `${po} is on the order list twice with two amounts.` };
    numbers.set(key, row.amount as number);
    const line = stampOrder({ po, amount: row.amount as number, account });
    if (seen.has(line.id)) continue;
    seen.add(line.id);
    lines.push(line);
  }
  return { ok: lines };
}

function vendorAccount(vendors: Vendor[], vendorId: string): string {
  return accountKey(vendors.find((vendor) => vendor.id === vendorId)?.accountNumber);
}

function accountOnLine(line: BankLine, payments: Payment[], vendors: Vendor[], book?: string): string {
  const columnAccount = accountKey(line.account);
  if (columnAccount) return columnAccount;
  if (line.direction !== "out") return "";
  const eligible = new Set(
    payments
      .filter((payment) => payment.amount === line.amount && billMoney(payment, book) === lineMoney(line))
      .map((payment) => vendorAccount(vendors, payment.vendorId))
      .filter((account) => account.length === 10),
  );
  const tokens = `${line.narration} ${line.reference}`.match(/\d{10}/g) ?? [];
  const hits = [...new Set(tokens.filter((token) => eligible.has(token)))];
  return hits.length === 1 ? hits[0] : "";
}

function emptyPicture(): CashPicture {
  return {
    brought: false,
    outNaira: 0,
    outCount: 0,
    inNaira: 0,
    seenNaira: 0,
    seenCount: 0,
    leftWithoutBookNaira: 0,
    leftWithoutBookCount: 0,
    leftAfterNoNaira: 0,
    leftAfterNoCount: 0,
    releasedNotSeenNaira: 0,
    releasedNotSeenCount: 0,
    untiedNaira: 0,
    untiedCount: 0,
    unresolvedNaira: 0,
    unresolvedCount: 0,
    openNaira: 0,
    openCount: 0,
    proved: false,
    matches: [],
    unseen: [],
    afterNo: [],
    notSeen: [],
    untied: [],
    unresolved: [],
    byAccount: [],
  };
}

/**
 * Match only an exact naira amount and the same 10-digit account, inside 21 days after the bill.
 * Two bills that both fit are not matched. A debit with no known account is not called a loss.
 */
export function reflect(
  lines: BankLine[] | undefined,
  payments: Payment[],
  vendors: Vendor[],
  decided: { released: Record<string, unknown>; rejected: Record<string, unknown>; currency?: string },
): CashPicture {
  if (!lines || lines.length === 0) return emptyPicture();
  const picture = emptyPicture();
  picture.brought = true;
  picture.proved = balancesFollow(lines);
  const book = decided.currency;
  const outs: { line: BankLine; account: string }[] = [];
  for (const line of lines) {
    if (line.direction === "in") picture.inNaira += line.amount;
    if (line.direction === "open") {
      picture.openNaira += line.amount;
      picture.openCount += 1;
    }
    if (line.direction !== "out") continue;
    picture.outNaira += line.amount;
    picture.outCount += 1;
    const account = accountOnLine(line, payments, vendors, book);
    if (!account) {
      picture.untied.push(line);
      picture.untiedNaira += line.amount;
      picture.untiedCount += 1;
      continue;
    }
    outs.push({ line, account });
  }
  const pairs: { line: BankLine; bill: Payment }[] = [];
  for (const item of outs) {
    const same = payments.filter((payment) => payment.amount === item.line.amount && vendorAccount(vendors, payment.vendorId) === item.account && billMoney(payment, book) === lineMoney(item.line));
    if (same.length === 0) {
      picture.unseen.push(item.line);
      picture.leftWithoutBookNaira += item.line.amount;
      picture.leftWithoutBookCount += 1;
      continue;
    }
    const near = same.filter((payment) => {
      const gap = daysApart(payment.date, item.line.date);
      return gap !== null && item.line.date >= payment.date && gap <= WINDOW_DAYS;
    });
    if (near.length === 0) {
      picture.unresolved.push(item.line);
      picture.unresolvedNaira += item.line.amount;
      picture.unresolvedCount += 1;
      continue;
    }
    for (const bill of near) pairs.push({ line: item.line, bill });
  }
  const byLine = new Map<string, Payment[]>();
  const byBill = new Map<string, BankLine[]>();
  for (const pair of pairs) {
    byLine.set(pair.line.id, [...(byLine.get(pair.line.id) ?? []), pair.bill]);
    byBill.set(pair.bill.id, [...(byBill.get(pair.bill.id) ?? []), pair.line]);
  }
  const matchedBills = new Set<string>();
  for (const item of outs) {
    const bills = byLine.get(item.line.id);
    if (!bills) continue;
    if (bills.length !== 1 || (byBill.get(bills[0].id) ?? []).length !== 1) {
      if (!picture.unresolved.some((line) => line.id === item.line.id)) {
        picture.unresolved.push(item.line);
        picture.unresolvedNaira += item.line.amount;
        picture.unresolvedCount += 1;
      }
      continue;
    }
    const bill = bills[0];
    matchedBills.add(bill.id);
    const match = { lineId: item.line.id, billId: bill.id };
    picture.matches.push(match);
    const released = Boolean(decided.released[bill.id]) && !decided.rejected[bill.id];
    if (released) {
      picture.seenNaira += item.line.amount;
      picture.seenCount += 1;
    } else {
      picture.afterNo.push(match);
      picture.leftAfterNoNaira += item.line.amount;
      picture.leftAfterNoCount += 1;
    }
  }
  for (const payment of payments) {
    if (!decided.released[payment.id] || decided.rejected[payment.id] || matchedBills.has(payment.id)) continue;
    picture.notSeen.push({ id: payment.id, amount: payment.amount });
    picture.releasedNotSeenNaira += payment.amount;
    picture.releasedNotSeenCount += 1;
  }
  const accounts = new Map<string, { outNaira: number; unseenNaira: number }>();
  for (const item of outs) {
    const row = accounts.get(item.account) ?? { outNaira: 0, unseenNaira: 0 };
    row.outNaira += item.line.amount;
    if (picture.unseen.some((line) => line.id === item.line.id)) row.unseenNaira += item.line.amount;
    accounts.set(item.account, row);
  }
  picture.byAccount = [...accounts.entries()]
    .map(([account, row]) => ({ account, ...row }))
    .sort((a, b) => b.unseenNaira - a.unseenNaira || b.outNaira - a.outNaira || a.account.localeCompare(b.account));
  return picture;
}

export function statementCoversBill(payment: Payment, lines: BankLine[] | undefined, payments: Payment[], vendors: Vendor[], book?: string): boolean {
  if (!lines || lines.length === 0) return false;
  return reflect(lines, payments, vendors, { released: {}, rejected: {}, currency: book }).matches.some((match) => match.billId === payment.id);
}

export function referenceFits(ref: string, billId: string, lines: BankLine[] | undefined, payments: Payment[], vendors: Vendor[]): "no-statement" | "ok" | "no" {
  if (!lines || lines.length === 0) return "no-statement";
  const picture = reflect(lines, payments, vendors, { released: {}, rejected: {} });
  const match = picture.matches.find((item) => item.billId === billId);
  if (!match) return "no";
  const line = lines.find((item) => item.id === match.lineId);
  if (!line) return "no";
  const needle = ref.trim().toUpperCase();
  if (needle.length < 4) return "no";
  const hay = `${line.reference}\n${line.narration}\n${line.id}`.toUpperCase();
  return hay.includes(needle) ? "ok" : "no";
}

export function orderFlag(payment: Payment, orders: OrderLine[] | undefined, accountNumber: string): Flag | null {
  if (!orders || orders.length === 0) return null;
  const po = (payment.po ?? "").trim();
  if (!po) {
    return {
      code: "order",
      severity: "hard",
      title: "This bill has no order number",
      detail: "An order list is on this book. A bill with no order number is not on it.",
    };
  }
  const found = orders.filter((order) => order.po.toLowerCase() === po.toLowerCase());
  if (found.length === 0) {
    return {
      code: "order",
      severity: "hard",
      title: "This order is not on the list",
      detail: `${po} is not on the order list that was brought in. A similar number is not a match.`,
    };
  }
  if (found.length > 1) {
    return {
      code: "order",
      severity: "hard",
      title: "This order number is on the list twice",
      detail: `${po} is on the order list more than once. It was not treated as a match.`,
    };
  }
  const order = found[0];
  if (order.amount !== payment.amount) {
    return {
      code: "order",
      severity: "hard",
      title: "The bill is not the order amount",
      detail: `${po} is ${order.amount} naira on the order list. This bill is ${payment.amount} naira. A different amount is not a match.`,
    };
  }
  const orderAccount = accountKey(order.account);
  const billAccount = accountKey(accountNumber);
  if (orderAccount && billAccount && orderAccount !== billAccount) {
    return {
      code: "order",
      severity: "hard",
      title: "The order account is not this vendor",
      detail: "The order list names a different account. It was not treated as the same order.",
    };
  }
  if (orderAccount && !billAccount) {
    return {
      code: "order",
      severity: "hard",
      title: "The vendor account does not fit the order",
      detail: "The order names an account. This vendor's account is not the same account, so it was not treated as a match.",
    };
  }
  return null;
}

export type InvoiceRow = {
  vendorName: string;
  amount: number;
  currency: PayCurrency;
  invoice: string;
  site: string;
  purpose: string;
  account: string;
  accountName: string;
};

/** A list already kept in another system. Whole units. A row that does not fit is refused, not shortened. */
export function parseInvoices(text: string): { ok: InvoiceRow[] } | { error: string } {
  const rows = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  if (rows.length === 0) return { error: "The invoice list is empty." };
  if (rows.length > 500) return { error: "Bring in at most 500 invoices at a time." };
  const delimiter = delimiterOf(rows[0]);
  const keys = splitRow(rows[0], delimiter).map(headerKey);
  const headed = keys.some((key) => key === "vendor" || key === "invoice");
  const vendorAt = headed ? column(keys, ["vendor", "vendorname", "supplier", "name"]) : 0;
  const amountAt = headed ? column(keys, ["amount", "value"]) : 1;
  const currencyAt = headed ? column(keys, ["currency", "ccy"]) : 2;
  const invoiceAt = headed ? column(keys, ["invoice", "invoicenumber", "inv"]) : 3;
  const siteAt = headed ? column(keys, ["site", "plant"]) : 4;
  const purposeAt = headed ? column(keys, ["purpose", "description", "narration"]) : 5;
  const accountAt = headed ? column(keys, ["account", "accountnumber", "iban"]) : 6;
  const nameAt = headed ? column(keys, ["accountname", "beneficiary"]) : 7;
  if (vendorAt < 0 || amountAt < 0 || invoiceAt < 0) return { error: "The invoice list needs a vendor, an amount and an invoice number." };
  const start = headed ? 1 : 0;
  const out: InvoiceRow[] = [];
  const seen = new Set<string>();
  for (let index = start; index < rows.length; index += 1) {
    const cells = splitRow(rows[index], delimiter);
    const vendorName = (cells[vendorAt] ?? "").trim().slice(0, 80);
    const amount = parseNaira(cells[amountAt] ?? "");
    const named = currencyAt >= 0 ? cellCurrency(cells[currencyAt] ?? "") : undefined;
    const invoice = (cells[invoiceAt] ?? "").trim().slice(0, 40);
    const site = ((siteAt >= 0 ? cells[siteAt] : "") ?? "").trim().slice(0, 40) || "Yard";
    const purpose = ((purposeAt >= 0 ? cells[purposeAt] : "") ?? "").trim().slice(0, 120);
    const account = accountKey(accountAt >= 0 ? cells[accountAt] : "");
    const accountName = ((nameAt >= 0 ? cells[nameAt] : "") ?? "").trim().slice(0, 80) || vendorName;
    if (vendorName.length < 2) return { error: `Row ${index + 1} has no vendor.` };
    if (amount === null) return { error: `Row ${index + 1} is not a whole amount. It was not rounded.` };
    if (named === null) return { error: `Row ${index + 1} names a currency this book does not use. Nothing was converted.` };
    if (invoice.length < 2) return { error: `Row ${index + 1} has no invoice number.` };
    if (purpose.length < 8) return { error: `Row ${index + 1} does not say what the bill is for.` };
    if (!account) return { error: `Row ${index + 1} has an account this file cannot carry unchanged.` };
    const key = invoice.toLowerCase();
    if (seen.has(key)) return { error: `${invoice} is on this list twice.` };
    seen.add(key);
    out.push({ vendorName, amount, currency: named ?? "NGN", invoice, site, purpose, account, accountName });
  }
  if (out.length === 0) return { error: "The invoice list has no invoices." };
  return { ok: out };
}

export function payFileCsv(rows: { id: string; account: string; accountName: string; amount: number; purpose: string }[]): string {
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const lines = ["reference,account_number,account_name,amount_naira,narration"];
  for (const row of rows) {
    lines.push([row.id, row.account, escape(row.accountName), String(row.amount), escape(row.purpose)].join(","));
  }
  return lines.join("\n");
}

export const PAY_CURRENCIES = ["NGN", "USD", "EUR", "GBP", "CNY", "HKD"] as const;
export type PayCurrency = (typeof PAY_CURRENCIES)[number];

export function payCurrency(value: string | undefined): PayCurrency {
  const code = (value ?? "").toUpperCase();
  return (PAY_CURRENCIES as readonly string[]).includes(code) ? (code as PayCurrency) : "NGN";
}

export type PayInstruction = {
  id: string;
  debtorAccount: string;
  debtorName: string;
  debtorBic?: string;
  creditorAccount: string;
  creditorName: string;
  amount: number;
  purpose: string;
};

export type PayFile = { xml: string; count: number; total: number; currency: PayCurrency; ids: string[]; leftOut: string[] };

/**
 * The file a bank already uploads. Whole units only. An account that does not fit is left out, not cut.
 * Currency is the one the company named. Nothing is converted.
 */
export function payFilePain(company: string, date: string, rows: PayInstruction[], currency: PayCurrency = "NGN"): PayFile {
  const leftOut: string[] = [];
  const ready: PayInstruction[] = [];
  for (const row of rows) {
    const reason = payRowFault(row);
    if (reason) leftOut.push(`${row.id}: ${reason}`);
    else ready.push({ ...row, purpose: row.purpose.slice(0, 140) });
  }
  ready.sort((a, b) => a.debtorAccount.localeCompare(b.debtorAccount) || a.id.localeCompare(b.id));
  const total = ready.reduce((sum, row) => sum + row.amount, 0);
  const groups = new Map<string, PayInstruction[]>();
  for (const row of ready) {
    const key = `${row.debtorAccount}|${row.debtorName}|${bicOf(row.debtorBic) ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const stamp = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "1970-01-01";
  const messageId = `OAS${hash(`${company}|${stamp}|${currency}|${ready.map((row) => row.id).join(",")}`)}`.slice(0, 35);
  const body = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">`,
    `<CstmrCdtTrfInitn>`,
    `<GrpHdr>`,
    `<MsgId>${xmlText(messageId)}</MsgId>`,
    `<CreDtTm>${stamp}T00:00:00</CreDtTm>`,
    `<NbOfTxs>${ready.length}</NbOfTxs>`,
    `<CtrlSum>${money(total)}</CtrlSum>`,
    `<InitgPty><Nm>${xmlText(company.slice(0, 70) || "Company")}</Nm></InitgPty>`,
    `</GrpHdr>`,
  ];
  let paymentIndex = 0;
  for (const list of groups.values()) {
    paymentIndex += 1;
    const groupTotal = list.reduce((sum, row) => sum + row.amount, 0);
    const debtor = list[0];
    body.push(
      `<PmtInf>`,
      `<PmtInfId>${xmlText(`${messageId}-${paymentIndex}`.slice(0, 35))}</PmtInfId>`,
      `<PmtMtd>TRF</PmtMtd>`,
      `<NbOfTxs>${list.length}</NbOfTxs>`,
      `<CtrlSum>${money(groupTotal)}</CtrlSum>`,
      `<ReqdExctnDt>${stamp}</ReqdExctnDt>`,
      `<Dbtr><Nm>${xmlText(debtor.debtorName.slice(0, 70))}</Nm></Dbtr>`,
      `<DbtrAcct>${accountId(debtor.debtorAccount)}</DbtrAcct>`,
      debtorAgent(debtor.debtorBic),
      `<ChrgBr>SLEV</ChrgBr>`,
    );
    for (const row of list) {
      body.push(
        `<CdtTrfTxInf>`,
        `<PmtId><EndToEndId>${xmlText(row.id)}</EndToEndId></PmtId>`,
        `<Amt><InstdAmt Ccy="${currency}">${money(row.amount)}</InstdAmt></Amt>`,
        `<Cdtr><Nm>${xmlText(row.creditorName.slice(0, 70))}</Nm></Cdtr>`,
        `<CdtrAcct>${accountId(row.creditorAccount)}</CdtrAcct>`,
        `<RmtInf><Ustrd>${xmlText(row.purpose)}</Ustrd></RmtInf>`,
        `</CdtTrfTxInf>`,
      );
    }
    body.push(`</PmtInf>`);
  }
  body.push(`</CstmrCdtTrfInitn>`, `</Document>`);
  return { xml: body.join("\n"), count: ready.length, total, currency, ids: ready.map((row) => row.id), leftOut };
}

function payRowFault(row: PayInstruction): string | null {
  if (!/^[A-Za-z0-9-]{1,35}$/.test(row.id)) return "the reference does not fit a payment file unchanged";
  if (!Number.isInteger(row.amount) || row.amount <= 0) return "the amount is not a whole unit. Cents and kobo are not rounded.";
  if (!accountId(row.debtorAccount)) return "the account the money leaves has no number this file can carry";
  if (!accountId(row.creditorAccount)) return "the vendor account has no number this file can carry";
  if (!row.debtorName.trim() || !row.creditorName.trim()) return "a name is missing";
  if (row.debtorName.length > 70 || row.creditorName.length > 70) return "a name is longer than the file allows, and it was not cut";
  return null;
}

function bicOf(value: string | undefined): string | null {
  const code = (value ?? "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(code) ? code : null;
}

function debtorAgent(bic: string | undefined): string {
  const code = bicOf(bic);
  if (!code) return `<DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt>`;
  return `<DbtrAgt><FinInstnId><BIC>${code}</BIC></FinInstnId></DbtrAgt>`;
}

function accountId(account: string): string | null {
  const compact = account.replace(/\s+/g, "").toUpperCase();
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return `<Id><IBAN>${xmlText(compact)}</IBAN></Id>`;
  if (/^\d{8,34}$/.test(compact)) return `<Id><Othr><Id>${compact}</Id></Othr></Id>`;
  return null;
}

function money(amount: number): string {
  return `${amount}.00`;
}

function xmlText(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    if (char === "&") return "&" + "amp;";
    if (char === "<") return "&" + "lt;";
    if (char === ">") return "&" + "gt;";
    if (char === '"') return "&" + "quot;";
    return "&" + "apos;";
  });
}

/** The seal of a file. The same text is the same seal in the browser and on the server. */
export async function sealText(body: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
