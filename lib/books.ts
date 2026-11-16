import { parseOrders, parseStatement, type BankLine, type OrderLine } from "./bank";

const MAX_FILE = 2_000_000;

export type Brought = { bank: BankLine[]; orders: OrderLine[]; kind: "bank" | "orders" };

/** Excel, Sage, QuickBooks, and a bank file. The bytes are the export. They are not a hold on the account. */
export async function readBooks(name: string, bytes: Uint8Array): Promise<{ ok: Brought } | { error: string }> {
  if (bytes.length === 0) return { error: "The file is empty." };
  if (bytes.length > MAX_FILE) return { error: "The file is over 2 MB. Split it, then bring it in." };
  const lower = name.toLowerCase();
  if (lower.endsWith(".xls") && !lower.endsWith(".xlsx")) return { error: "This is the old Excel file. Save it as xlsx or csv. Nothing was saved." };
  try {
    if (lower.endsWith(".xlsx")) return fromText(await sheetText(bytes));
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/^\uFEFF/, "");
    if (lower.endsWith(".ofx") || lower.endsWith(".qbo") || lower.endsWith(".qfx") || /<OFX>|OFXHEADER/i.test(text.slice(0, 400))) return fromText(ofxText(text));
    if (lower.endsWith(".iif") || /^\s*!TRNS/i.test(text) || /^\s*!SPL/i.test(text)) return fromText(iifText(text));
    return fromText(text);
  } catch {
    return { error: "This file could not be read. Save it as csv and bring that in. Nothing was saved." };
  }
}

function fromText(text: string): { ok: Brought } | { error: string } {
  const head = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  const keys = head.toLowerCase().replace(/[^a-z,;\t]/g, "");
  const orderLike = /\b(po|ordernumber|ponumber|purchaseorder)\b/.test(keys) && !/\bdate\b|debit|credit|spent|received/.test(keys);
  if (orderLike) {
    const parsed = parseOrders(text);
    if ("error" in parsed) return parsed;
    return { ok: { bank: [], orders: parsed.ok, kind: "orders" } };
  }
  const parsed = parseStatement(text);
  if ("error" in parsed) return parsed;
  return { ok: { bank: parsed.ok, orders: [], kind: "bank" } };
}

/** A bank's list. Amounts are kobo. A line that is not whole naira is refused, not rounded. */
export function linesFromFeed(
  rows: { amount: number; type: string; date: string; narration?: string; balance?: number | null }[],
  account: string,
): { ok: BankLine[] } | { error: string } {
  if (rows.length === 0) return { error: "The bank returned no lines." };
  const withBalance = rows.every((row) => typeof row.balance === "number");
  const lines = [withBalance ? "Date,Debit,Credit,Account,Narration,Balance" : "Date,Debit,Credit,Account,Narration"];
  for (const row of rows) {
    const naira = wholeNaira(row.amount);
    if (naira === null) return { error: "A line from the bank is not a whole naira. It was not rounded, and the pull was not saved." };
    const day = row.date.slice(0, 10);
    const kind = row.type.toLowerCase();
    const debit = kind === "debit" || kind === "out" ? String(Math.abs(naira)) : "";
    const credit = kind === "credit" || kind === "in" ? String(Math.abs(naira)) : "";
    if (!debit && !credit) return { error: "A line from the bank does not say debit or credit. The pull was not saved." };
    const narration = (row.narration ?? "").replace(/[\r\n,]/g, " ").slice(0, 180);
    if (!withBalance) {
      lines.push([day, debit, credit, account, narration].join(","));
      continue;
    }
    const balance = wholeNaira(row.balance as number, true);
    if (balance === null) return { error: "A balance from the bank is not a whole naira. The pull was not saved." };
    lines.push([day, debit, credit, account, narration, String(balance)].join(","));
  }
  const parsed = parseStatement(lines.join("\n"));
  if ("error" in parsed) return parsed;
  return { ok: parsed.ok };
}

function wholeNaira(kobo: number, allowZero = false): number | null {
  if (!Number.isInteger(kobo)) return null;
  if (kobo === 0) return allowZero ? 0 : null;
  if (Math.abs(kobo) % 100 !== 0) return null;
  return kobo / 100;
}

function ofxText(text: string): string {
  const account = /<ACCTID>([^<\r\n]+)/i.exec(text)?.[1]?.trim() ?? "";
  const rows = ["Date,Debit,Credit,Account,Narration,Reference"];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  for (const block of blocks) {
    const end = block.split(/<\/STMTTRN>/i)[0] ?? block;
    const date = tag(end, "DTPOSTED").slice(0, 8);
    const iso = date.length === 8 ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` : "";
    const raw = tag(end, "TRNAMT");
    const negative = raw.trim().startsWith("-");
    const amount = raw.replace(/^-/, "");
    const kind = tag(end, "TRNTYPE").toUpperCase();
    const credit = kind.includes("CREDIT") || kind === "DEP" || kind === "DIRECTDEP" || kind === "INT";
    const debit = kind.includes("DEBIT") || kind === "CHECK" || kind === "FEE" || kind === "POS" || kind === "ATM" || kind === "PAYMENT" || kind === "DIRECTDEBIT";
    const out = credit ? false : negative || debit;
    const narration = `${tag(end, "NAME")} ${tag(end, "MEMO")}`.trim();
    const reference = tag(end, "FITID") || tag(end, "CHECKNUM");
    rows.push([iso, out ? amount : "", out ? "" : amount, account, narration.replace(/,/g, " "), reference.replace(/,/g, " ")].join(","));
  }
  return rows.join("\n");
}

function tag(block: string, name: string): string {
  const match = new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block);
  return match?.[1]?.trim() ?? "";
}

function iifText(text: string): string {
  const rows = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((line) => line.trim());
  const header = (rows.find((line) => line.startsWith("!TRNS") || line.startsWith("!SPL")) ?? "").split("\t").map((cell) => cell.toLowerCase().replace(/[^a-z]/g, ""));
  const at = (name: string) => header.indexOf(name);
  const dateAt = at("date");
  const amountAt = at("amount");
  const memoAt = at("memo");
  const nameAt = at("name");
  const docAt = at("docnum");
  const accountAt = at("accnt");
  const out = ["Date,Debit,Credit,Account,Narration,Reference"];
  for (const line of rows) {
    if (line.startsWith("!") || line.startsWith("END")) continue;
    if (!line.startsWith("TRNS") && !line.startsWith("SPL")) continue;
    const cells = line.split("\t");
    const amount = cells[amountAt] ?? "";
    const negative = amount.trim().startsWith("-") || amount.trim().startsWith("(");
    const bare = amount.replace(/^-/, "").replace(/^\(/, "").replace(/\)$/, "");
    const narration = [cells[nameAt] ?? "", cells[memoAt] ?? ""].filter(Boolean).join(" ").replace(/,/g, " ");
    const account = (cells[accountAt] ?? "").replace(/\D/g, "").slice(0, 10);
    out.push([cells[dateAt] ?? "", negative ? bare : "", negative ? "" : bare, account, narration, (cells[docAt] ?? "").replace(/,/g, " ")].join(","));
  }
  return out.join("\n");
}

async function sheetText(bytes: Uint8Array): Promise<string> {
  const files = await unzip(bytes);
  const shared = textOf(files, "xl/sharedStrings.xml");
  const strings = shared ? sharedStrings(shared) : [];
  const sheet = textOf(files, "xl/worksheets/sheet1.xml");
  if (!sheet) throw new Error("no sheet");
  const grid = sheetGrid(sheet, strings);
  if (grid.length === 0) throw new Error("empty");
  return grid.map((row) => row.map(csvCell).join(",")).join("\n");
}

function textOf(files: Map<string, Uint8Array>, name: string): string | null {
  const found = [...files.entries()].find(([key]) => key.replace(/\\/g, "/").endsWith(name));
  return found ? new TextDecoder().decode(found[1]) : null;
}

function sharedStrings(xml: string): string[] {
  const items: string[] = [];
  for (const block of xml.split(/<si[\s>]/).slice(1)) {
    const texts = [...block.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => decodeXml(match[1]));
    items.push(texts.join(""));
  }
  return items;
}

function sheetGrid(xml: string, strings: string[]): string[][] {
  const rows: string[][] = [];
  for (const block of xml.split(/<row[\s>]/).slice(1)) {
    const row: string[] = [];
    for (const cell of block.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = /\br="([A-Z]+)\d+"/.exec(cell[1]);
      const index = ref ? columnIndex(ref[1]) : row.length;
      const kind = /\bt="([^"]+)"/.exec(cell[1])?.[1] ?? "";
      const value = /<v>([^<]*)<\/v>/.exec(cell[2])?.[1] ?? "";
      const inline = [...cell[2].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => decodeXml(match[1])).join("");
      let text = inline || decodeXml(value);
      if (kind === "s") text = strings[Number(value)] ?? "";
      while (row.length < index) row.push("");
      row[index] = text;
    }
    if (row.some((cell) => cell !== "")) rows.push(row);
  }
  if (rows.length === 0) return rows;
  const dateCols = new Set<number>();
  rows[0].forEach((cell, index) => {
    if (/date/i.test(cell)) dateCols.add(index);
  });
  return rows.map((row, index) => {
    if (index === 0) return row;
    return row.map((cell, column) => (dateCols.has(column) ? excelDate(cell) : cell));
  });
}

function columnIndex(letters: string): number {
  let value = 0;
  for (const letter of letters) value = value * 26 + (letter.charCodeAt(0) - 64);
  return value - 1;
}

export function excelDate(raw: string): string {
  if (!/^\d+(\.\d+)?$/.test(raw.trim())) return raw;
  const serial = Math.floor(Number(raw));
  if (serial < 60 || serial > 80000) return raw;
  const time = Date.UTC(1899, 11, 30) + serial * 86400000;
  return new Date(time).toISOString().slice(0, 10);
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function decodeXml(value: string): string {
  return value.replace(/</g, "<").replace(/>/g, ">").replace(/"/g, '"').replace(/'/g, "'").replace(/&/g, "&");
}

async function unzip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const flag = view.getUint16(offset + 6, true);
    const size = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const start = offset + 30 + nameLen + extraLen;
    if (flag & 0x8) throw new Error("zip");
    const data = bytes.subarray(start, start + size);
    const out = method === 0 ? data : method === 8 ? await inflate(data) : null;
    if (!out) throw new Error("zip");
    files.set(name, out);
    offset = start + size;
  }
  if (files.size === 0) throw new Error("zip");
  return files;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new Error("zip");
  const copy = new Uint8Array(data);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
