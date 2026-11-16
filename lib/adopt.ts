import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "crypto";
import { accountKey } from "./bank";

const ROLES = ["finance", "procurement", "site", "counter", "witness"] as const;

function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

function roleOf(value: string): (typeof ROLES)[number] | null {
  const word = value.trim().toLowerCase();
  if (word === "gate" || word === "gate counter") return "counter";
  return (ROLES as readonly string[]).includes(word) ? (word as (typeof ROLES)[number]) : null;
}

/** A user list from the company. Name and chair only. No codes. */
export function parseRoster(text: string): { ok: { name: string; role: string }[] } | { error: string } {
  const rows = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
  if (rows.length === 0) return { error: "The user list is empty." };
  if (rows.length > 80) return { error: "Bring in at most 80 people at a time." };
  const headed = /^name\b/i.test(rows[0]) && /role/i.test(rows[0]);
  const start = headed ? 1 : 0;
  const out: { name: string; role: string }[] = [];
  const seen = new Set<string>();
  for (let index = start; index < rows.length; index += 1) {
    const cells = rows[index].split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
    const name = oneLine(cells[0] ?? "");
    const role = roleOf(cells[1] ?? "");
    if (name.length < 2) return { error: `Row ${index + 1} has no name.` };
    if (!role) return { error: `Row ${index + 1} needs a chair: finance, procurement, site, gate, or witness.` };
    const key = name.toLowerCase();
    if (seen.has(key)) return { error: `${name} is on this list twice.` };
    seen.add(key);
    out.push({ name, role });
  }
  if (out.length === 0) return { error: "The user list has no people." };
  return { ok: out };
}

/** A vendor name and the account the bank already has. This does not approve the vendor. */
export function parseVendorFile(text: string): { ok: { name: string; account: string }[] } | { error: string } {
  const rows = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
  if (rows.length === 0) return { error: "The vendor list is empty." };
  if (rows.length > 200) return { error: "Bring in at most 200 vendors at a time." };
  const headed = /^name\b/i.test(rows[0]);
  const start = headed ? 1 : 0;
  const out: { name: string; account: string }[] = [];
  const seen = new Set<string>();
  for (let index = start; index < rows.length; index += 1) {
    const cells = rows[index].split(",").map((cell) => cell.trim().replace(/^"|"$/g, ""));
    const name = oneLine(cells[0] ?? "");
    const account = accountKey(cells[1] ?? "");
    if (name.length < 2) return { error: `Row ${index + 1} has no vendor.` };
    if (!account) return { error: `Row ${index + 1} has an account this file cannot carry unchanged.` };
    if (seen.has(account)) return { error: `${account} is on this list twice.` };
    seen.add(account);
    out.push({ name, account });
  }
  if (out.length === 0) return { error: "The vendor list has no vendors." };
  return { ok: out };
}

export type DoorParts = { people: string; vendors: string; invoices: string };

/** The file an existing system can write. Three sections. Not a live connection. */
export function parseDoor(text: string): DoorParts {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  const parts: DoorParts = { people: "", vendors: "", invoices: "" };
  if (!normalized) return parts;
  if (!/^\[[a-z]+\]/i.test(normalized) && !normalized.includes("\n[")) {
    const first = normalized.split("\n")[0]?.toLowerCase() ?? "";
    if (first.includes("role")) parts.people = normalized;
    else if (first.includes("invoice") || (first.includes("amount") && first.includes("vendor"))) parts.invoices = normalized;
    else if (first.includes("account")) parts.vendors = normalized;
    return parts;
  }
  for (const chunk of normalized.split(/\n(?=\[[a-z]+\])/i)) {
    const lines = chunk.trim().split("\n");
    const head = lines[0].trim().toLowerCase();
    const body = lines.slice(1).join("\n").trim();
    if (head === "[people]") parts.people = body;
    if (head === "[vendors]") parts.vendors = body;
    if (head === "[invoices]") parts.invoices = body;
  }
  return parts;
}

export function doorFile(input: {
  company: string;
  history: string;
  chairs: string;
  publicKey: string;
  people: { name: string; role: string; hasCode: boolean }[];
  vendors: { name: string; account: string }[];
  bills: { id: string; vendor: string; amount: number; currency: string; invoice: string; purpose: string }[];
}): string {
  const lines = [
    "# Oasward file door. This is not a live connection to another system.",
    `company,${oneLine(input.company)}`,
    `history,${oneLine(input.history)}`,
    `chairs,${oneLine(input.chairs)}`,
    `public_key,${input.publicKey || "none"}`,
    "",
    "[people]",
    "name,role,has_code",
    ...input.people.map((person) => `${person.name.replace(/,/g, " ")},${person.role},${person.hasCode ? "yes" : "no"}`),
    "",
    "[vendors]",
    "name,account",
    ...input.vendors.map((vendor) => `${vendor.name.replace(/,/g, " ")},${vendor.account}`),
    "",
    "[invoices]",
    "vendor,amount,currency,invoice,site,purpose,account,accountName",
    ...input.bills.map((bill) => [bill.vendor, String(bill.amount), bill.currency, bill.invoice, "Yard", bill.purpose, "", bill.vendor].join(",")),
    "",
  ];
  return lines.join("\n");
}

/** A key the company holds. The private half is returned once and is not derived from this server. */
export function makeKeyPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
  };
}

export function publicFromPrivate(privateKey: string): string | null {
  if (!/^[A-Za-z0-9_-]{40,200}$/.test(privateKey)) return null;
  try {
    const key = createPrivateKey({ key: Buffer.from(privateKey, "base64url"), format: "der", type: "pkcs8" });
    return createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64url");
  } catch {
    return null;
  }
}

export type ReportFacts = {
  company: string;
  at: string;
  history: string;
  lines: number;
  tip: string;
  chairs: string;
  vendors: number;
  bills: number;
  people: string[];
};

function reportBody(facts: ReportFacts, publicKey: string): string {
  return [
    "Oasward book report",
    `Company: ${oneLine(facts.company) || "This book"}`,
    `Issued: ${oneLine(facts.at)}`,
    `History: ${oneLine(facts.history)}`,
    `Lines: ${facts.lines}`,
    `Tip: ${oneLine(facts.tip) || facts.history}`,
    `Chairs: ${oneLine(facts.chairs)}`,
    `Vendors: ${facts.vendors}`,
    `Bills: ${facts.bills}`,
    ...facts.people.slice(0, 80).map((person) => `Person: ${oneLine(person)}`),
    "This is the company's signature on this book.",
    "It is not an outside auditor's opinion.",
    "An auditor checks the signature against the public key below, then reads the book.",
    "This file is not a live connection to another system.",
    `Public key: ${publicKey}`,
  ].join("\n");
}

/** Sign with the company's private key. Returns null when that key is not a key. */
export function issueReport(facts: ReportFacts, privateKey: string): string | null {
  const publicKey = publicFromPrivate(privateKey);
  if (!publicKey) return null;
  const body = reportBody(facts, publicKey);
  const key = createPrivateKey({ key: Buffer.from(privateKey, "base64url"), format: "der", type: "pkcs8" });
  const signature = sign(null, Buffer.from(body), key).toString("base64url");
  return `${body}\nSignature: ${signature}\n`;
}

export type ReportRead = { ok: true; company: string; history: string; issued: string } | { ok: false; reason: string };

/** Check the report against the public key printed on it. This server's key is not used. */
export function readReport(text: string): ReportRead {
  const mark = "\nSignature: ";
  const at = text.lastIndexOf(mark);
  if (at < 0) return { ok: false, reason: "This is not a book report." };
  const body = text.slice(0, at);
  const signature = text.slice(at + mark.length).trim();
  const keyLine = body.match(/^Public key: ([A-Za-z0-9_-]+)$/m);
  const company = body.match(/^Company: (.+)$/m)?.[1] ?? "";
  const history = body.match(/^History: (.+)$/m)?.[1] ?? "";
  const issued = body.match(/^Issued: (.+)$/m)?.[1] ?? "";
  if (!keyLine || !history || !/^[A-Za-z0-9_-]+$/.test(signature)) return { ok: false, reason: "This is not a book report." };
  try {
    const key = createPublicKey({ key: Buffer.from(keyLine[1], "base64url"), format: "der", type: "spki" });
    const good = verify(null, Buffer.from(body), key, Buffer.from(signature, "base64url"));
    if (!good) return { ok: false, reason: "The signature does not match. A line was changed." };
  } catch {
    return { ok: false, reason: "This public key does not open the signature." };
  }
  return { ok: true, company, history, issued };
}
