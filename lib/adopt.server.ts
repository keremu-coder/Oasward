import { randomBytes } from "crypto";
import { doorFile, issueReport, makeKeyPair, parseDoor, parseRoster, parseVendorFile, publicFromPrivate, type ReportFacts } from "./adopt";
import { recordState } from "./centre";
import { exclusive } from "./exclusive";
import { addSeat, doorState, liveSeat, readCompany, readCookie, readLedger, writeCompany, writeLedger, isCompanyOwner, scopeOf } from "./door.server";
import { sealTrail } from "./chain";
import { nowStamp, type Vendor } from "./ledger";

function owner(request: Request) {
  return liveSeat(readCookie(request));
}

async function note(companyId: string, text: string): Promise<void> {
  await exclusive(`ledger:${companyId}`, async () => {
    const ledger = await readLedger(companyId);
    const at = nowStamp();
    const entry = { id: `door-${at}-${ledger.audit.length}`, at, actor: "Chairman", text, tone: "ok" as const };
    await writeLedger({ ...ledger, audit: sealTrail([entry, ...ledger.audit]) }, companyId);
  });
}

export async function createCompanyKey(request: Request, current = ""): Promise<{ error: string } | { ok: true; privateKey: string; publicKey: string }> {
  const person = await owner(request);
  if (!person || !isCompanyOwner(person)) return { error: "Only the owner can make the company key." };
  const made = makeKeyPair();
  const saved = await exclusive("company", async () => {
    const book = await readCompany(person.id, scopeOf(person));
    if (book.key) {
      const held = publicFromPrivate(current);
      if (held !== book.key) return { error: "Paste the current company key to replace it. The private key is not stored here." };
    }
    await writeCompany({ ...book, key: made.publicKey }, scopeOf(person));
    return null;
  });
  if (saved) return saved;
  try {
    await note(person.company, "The company key was set. The private key was not stored.");
  } catch {
    // The public key is already on the book. Losing the audit line must not hide the private key.
  }
  return { ok: true, privateKey: made.privateKey, publicKey: made.publicKey };
}

export async function signCompanyReport(request: Request, privateKey: string): Promise<{ error: string } | { ok: true; text: string }> {
  const person = await owner(request);
  if (!person || !isCompanyOwner(person)) return { error: "Only the owner can sign the book report." };
  const book = await readCompany(person.id, scopeOf(person));
  if (!book.key) return { error: "Make the company key first. This server will not sign the report as the company." };
  if (publicFromPrivate(privateKey) !== book.key) return { error: "That key is not this company's." };
  const ledger = await readLedger(scopeOf(person));
  const door = await doorState(true, person.company);
  const history = recordState(ledger.audit);
  const facts: ReportFacts = {
    company: book.live ? book.name : "Practice book",
    at: new Date().toISOString(),
    history,
    lines: ledger.audit.length,
    tip: history === "intact" ? ledger.audit[0]?.link || "intact" : history,
    chairs: `${door.seats.used} of ${door.seats.included}`,
    vendors: book.vendors.length,
    bills: book.payments.length,
    people: door.people.map((item) => `${item.name}, ${item.role ?? "chair"}`),
  };
  const text = issueReport(facts, privateKey);
  if (!text) return { error: "That key is not a key." };
  try {
    await note(person.company, "A book report was signed with the company key. The private key was not stored.");
  } catch {
    // The report is already signed. The private key was not written.
  }
  return { ok: true, text };
}

export async function importRoster(request: Request, text: string): Promise<{ error: string } | { ok: true; added: number; stopped: string }> {
  const person = await owner(request);
  if (!person || !isCompanyOwner(person)) return { error: "Only the owner can bring in a user list." };
  const parsed = parseRoster(text);
  if ("error" in parsed) return parsed;
  let added = 0;
  let stopped = "";
  for (const row of parsed.ok) {
    const result = await addSeat(request, row.name, row.role);
    if ("error" in result) {
      stopped = result.error;
      break;
    }
    added += 1;
  }
  return { ok: true, added, stopped };
}

export async function importVendors(request: Request, text: string): Promise<{ error: string } | { ok: true; added: number }> {
  const person = await owner(request);
  if (!person || !isCompanyOwner(person)) return { error: "Only the owner can bring in a vendor list." };
  const parsed = parseVendorFile(text);
  if ("error" in parsed) return parsed;
  let added = 0;
  await exclusive("company", async () => {
    const book = await readCompany(person.id, scopeOf(person));
    const vendors = [...book.vendors];
    const held = new Set(vendors.map((vendor) => vendor.accountNumber.replace(/\s+/g, "").toUpperCase()));
    for (const row of parsed.ok) {
      if (held.has(row.account)) continue;
      const vendor: Vendor = {
        id: `vn-${randomBytes(4).toString("hex")}`,
        name: row.name,
        cac: "Not on file",
        tin: "",
        tinValid: false,
        incorporated: "",
        firstPaid: "",
        shelf: false,
        bank: "Not on file",
        accountName: row.name,
        accountNumber: row.account,
        directors: "",
        historicalPaid: 0,
      };
      vendors.push(vendor);
      held.add(row.account);
      added += 1;
    }
    if (added > 0) await writeCompany({ ...book, vendors }, scopeOf(person));
  });
  if (added > 0) {
    try {
      await note(person.company, `${added} vendors were brought in from a file. None of them is approved.`);
    } catch {
      // The vendors are on the book. The line can wait.
    }
  }
  return { ok: true, added };
}

export async function exportDoor(request: Request): Promise<{ error: string } | { ok: true; file: string; hasKey: boolean }> {
  const person = await owner(request);
  if (!person || !isCompanyOwner(person)) return { error: "Only the owner can take the book file." };
  const book = await readCompany(person.id, scopeOf(person));
  const ledger = await readLedger(scopeOf(person));
  const door = await doorState(true, person.company);
  const history = recordState(ledger.audit);
  const file = doorFile({
    company: book.live ? book.name : "Practice book",
    history,
    chairs: `${door.seats.used} of ${door.seats.included}`,
    publicKey: book.key ?? "",
    people: door.people.map((item) => ({ name: item.name, role: item.role ?? "chair", hasCode: Boolean(item.hasCode) })),
    vendors: book.vendors.map((vendor) => ({ name: vendor.name, account: vendor.accountNumber })),
    bills: book.payments.map((payment) => ({
      id: payment.id,
      vendor: book.vendors.find((vendor) => vendor.id === payment.vendorId)?.name ?? "",
      amount: payment.amount,
      currency: payment.currency ?? "NGN",
      invoice: payment.invoice,
      purpose: payment.purpose,
    })),
  });
  return { ok: true, file, hasKey: Boolean(book.key) };
}

export async function importDoor(request: Request, text: string): Promise<{ error: string } | { ok: true; addedPeople: number; addedVendors: number; stopped: string; invoices: string }> {
  if (text.length > 100_000) return { error: "That file is too long." };
  const parts = parseDoor(text);
  if (!parts.people && !parts.vendors && !parts.invoices) return { error: "This file has no people, no vendors and no invoices." };
  let addedPeople = 0;
  let addedVendors = 0;
  let stopped = "";
  if (parts.people) {
    const people = await importRoster(request, parts.people);
    if ("error" in people) return people;
    addedPeople = people.added;
    stopped = people.stopped;
  }
  if (parts.vendors) {
    const vendors = await importVendors(request, parts.vendors);
    if ("error" in vendors) return vendors;
    addedVendors = vendors.added;
  }
  return { ok: true, addedPeople, addedVendors, stopped, invoices: parts.invoices };
}
