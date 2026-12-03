import { randomBytes } from "crypto";
import { addCompany, alertCompany, doorPeople, groupBrief, isOwner, liveSeat, openCompany, publicGroup, readCompany, readCookie, readGroup, refuseCrossSite, registryRequired, scopeOf, trialView, writeCompany, writeLedger, type CompanyBook } from "@/lib/door.server";
import { tellIfNew } from "@/lib/alert.server";
import { ceoAlerts } from "@/lib/centre";
import { exclusive } from "@/lib/exclusive";
import { companyLedger, goodsWords, hideInvoiceNumbers, nowStamp, shelfFromDates, todayStamp, type Payment, type Vendor } from "@/lib/ledger";
import { sameLegalName, lookupLegalEntity, type WorldHit } from "@/lib/world";
import { lookupNigeria, type NgHit } from "@/lib/nigeria";
import { readLedger } from "@/lib/door.server";
import { sealTrail } from "@/lib/chain";
import { parseInvoices, type InvoiceRow } from "@/lib/bank";
import { store } from "@/lib/store";

function clean(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.id === "owner" && person.company !== "home") {
    return Response.json({ error: "Customer company records are not available to the Oasward platform operator. Use the company's approved support-access process." }, { status: 403 });
  }
  const scope = scopeOf(person);
  const [company, brief, trial] = await Promise.all([
    readCompany(person.id, scope),
    isOwner(person) ? groupBrief() : Promise.resolve([]),
    isOwner(person) ? trialView().then((view) => view.sentence) : Promise.resolve(""),
  ]);
  return Response.json({ company: hideInvoiceNumbers(company, person.role), group: publicGroup(await readGroup(), isOwner(person)), brief, trial });
}

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const filing = person.role === "chairman" || person.role === "finance" || person.role === "procurement" || person.role === "site";
  const body = (await request.json().catch(() => null)) as {
    name?: string;
    seats?: Record<string, string>;
    bill?: {
      vendorName?: string;
      bank?: string;
      accountName?: string;
      accountNumber?: string;
      directors?: string;
      amount?: number;
      purpose?: string;
      requestedBy?: string;
      site?: string;
      invoice?: string;
      needsField?: boolean;
      qty?: number;
      tin?: string;
      incorporated?: string;
      currency?: string;
    };
    live?: boolean;
    industry?: string;
    line?: number;
    watch?: boolean;
    newCompany?: string;
    open?: string;
    invoices?: string;
    checkVendor?: string;
  } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  if (person.id === "owner" && person.company !== "home") {
    if (body.open !== "home") {
      return Response.json({ error: "The Oasward platform operator may only return to the platform workspace from a customer company. Customer records and actions require the company's own CEO." }, { status: 403 });
    }
    const returned = await openCompany("home", person.id);
    if ("error" in returned) return Response.json({ error: returned.error }, { status: 400 });
    const homeSeat = await liveSeat(readCookie(request));
    if (!homeSeat || homeSeat.id !== "owner" || homeSeat.company !== "home") {
      return Response.json({ error: "The platform workspace could not be restored. Sign in again." }, { status: 503 });
    }
    const [homeBook, homeLedger, homeGroup] = await Promise.all([readCompany(homeSeat.id), readLedger(), readGroup()]);
    return Response.json({
      company: hideInvoiceNumbers(homeBook, homeSeat.role),
      ledger: homeLedger,
      group: publicGroup(homeGroup, true),
      workspace: "home",
    }, { headers: { "cache-control": "no-store" } });
  }
  const scope = scopeOf(person);
  const hold = async <T>(job: () => Promise<T>): Promise<T> => {
    const shared = store();
    return shared.critical ? shared.critical(job) : job();
  };
  if (typeof body.checkVendor === "string") {
    if (person.role !== "chairman" && person.role !== "finance") {
      return Response.json({ error: "Only the owner or finance can ask the public register." }, { status: 403 });
    }
    const book = await readCompany(person.id, scope);
    const vendor = book.vendors.find((item) => item.id === body.checkVendor);
    if (!vendor) return Response.json({ error: "That supplier is not on this book." }, { status: 400 });
    const ng = await lookupNigeria(vendor.name);
    const saved = await hold(() => exclusive("company", async () => {
      const fresh = await readCompany(person.id, scope);
      const vendors = fresh.vendors.map((item) => (item.id === vendor.id ? { ...item, ng, ...(ng.rc ? { cac: ng.rc } : {}), ...(ng.opened ? { incorporated: ng.opened } : {}) } : item));
      const next = { ...fresh, vendors };
      await writeCompany(next, scope);
      return next;
    }));
    return Response.json({ company: hideInvoiceNumbers(saved, person.role), checked: ng });
  }
  const writingBill = typeof body.invoices === "string" || Boolean(body.bill);
  const ownerChange = body.live !== undefined || typeof body.name === "string" || Boolean(body.seats) || body.line !== undefined || body.industry !== undefined || body.watch !== undefined;
  if (ownerChange && person.role !== "chairman") return Response.json({ error: "Only the owner can change the company." }, { status: 403 });
  if (writingBill && !filing) return Response.json({ error: "This seat cannot file a bill." }, { status: 403 });
  if (!writingBill && person.role !== "chairman") return Response.json({ error: "Only the owner can change the company." }, { status: 403 });
  if (typeof body.invoices === "string") {
    const parsed = parseInvoices(body.invoices);
    if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
    try {
      const saved = await hold(() => exclusive("company", async () => {
        const book = await readCompany(person.id, scope);
        const ledger = await readLedger(scope);
        const priorAlerts = ceoAlerts(ledger);
        const before = new Set(book.payments.map((item) => item.id));
        const added = addInvoiceList(book, parsed.ok, ledger.goods ?? [], person.name);
        if ("error" in added) return added;
        const billAt = { ...(ledger.billAt ?? {}) };
        const at = nowStamp();
        for (const payment of added.ok.payments) {
          if (!before.has(payment.id)) billAt[payment.id] = at;
        }
        await writeLedger({ ...ledger, billAt }, scope);
        await writeCompany(added.ok, scope);
        await tellIfNew(await alertCompany(person.id, scope), priorAlerts, ceoAlerts(await readLedger(scope))).catch(() => undefined);
        return { book: added.ok, count: added.count };
      }));
      if ("error" in saved) return Response.json({ error: saved.error }, { status: 400 });
      return Response.json({ company: hideInvoiceNumbers(saved.book, person.role), count: saved.count });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The invoices were not brought in.";
      if (message.startsWith("The record")) return Response.json({ error: message }, { status: 503 });
      throw error;
    }
  }
  if (typeof body.newCompany === "string") {
    if (!isOwner(person)) return Response.json({ error: "Only the owner can add a company." }, { status: 403 });
    if (registryRequired()) return Response.json({ error: "A company is added from an approved registration. Invite the company first, then start it from the registrations list." }, { status: 403 });
    const added = await addCompany(clean(body.newCompany, 80));
    if ("error" in added) return Response.json({ error: added.error }, { status: 400 });
    return Response.json({ company: hideInvoiceNumbers(await readCompany(person.id, scope), person.role), ledger: await readLedger(scope), group: publicGroup(await readGroup(), true) });
  }
  if (typeof body.open === "string") {
    if (!isOwner(person)) return Response.json({ error: "Only the owner moves between companies." }, { status: 403 });
    const switched = await openCompany(clean(body.open, 20), person.id);
    if ("error" in switched) return Response.json({ error: switched.error }, { status: 400 });
    return Response.json({ company: hideInvoiceNumbers(await readCompany(person.id, scope), person.role), ledger: await readLedger(scope), group: publicGroup(await readGroup(), true) });
  }
  const [checked, ng] = await Promise.all([
    body.bill?.vendorName ? lookupLegalEntity(body.bill.vendorName) : Promise.resolve(null),
    body.bill?.vendorName ? lookupNigeria(body.bill.vendorName) : Promise.resolve(null),
  ]);

  try {
    const company = await hold(() => exclusive("company", async () => {
      const book = await readCompany(person.id, scope);
      const priorAlerts = ceoAlerts(await readLedger(scope));
      if (typeof body.name === "string" && body.name.trim()) book.name = clean(body.name, 80);
      if (body.seats && typeof body.seats === "object") {
        const roster = await doorPeople(person.company || "home");
        for (const seat of roster) {
          const name = body.seats[seat.id];
          if (typeof name === "string" && name.trim()) book.seats[seat.id] = clean(name, 60);
        }
        const seatNames = roster.map((seat) => book.seats[seat.id]?.trim().toLowerCase()).filter((name) => name);
        if (new Set(seatNames).size !== seatNames.length) return { error: "Two seats cannot use the same name. One person does not hold two keys." };
      }
      let carried: Record<string, string> | undefined;
      if (body.bill) {
        const ledger = await readLedger(scope);
        const before = new Set(book.payments.map((item) => item.id));
        const added = addBill(book, body.bill, checked, ledger.goods ?? [], person.role === "chairman" ? "" : person.name, ng);
        if ("error" in added) return added;
        book.vendors = added.ok.vendors;
        book.payments = added.ok.payments;
        const billAt = { ...(ledger.billAt ?? {}) };
        const at = nowStamp();
        for (const payment of added.ok.payments) {
          if (!before.has(payment.id)) billAt[payment.id] = at;
        }
        carried = billAt;
        if (!(body.live === true && !book.live)) await writeLedger({ ...ledger, billAt }, scope);
      }
      let ledgerOut = null;
      if (body.live === true && !book.live) {
        if (!book.name || book.name === "Bonny Reach Energy") return { error: "Write your company's name. That name belongs to the demonstration company." };
        book.live = true;
        const opened = companyLedger(book.name, Number(body.line), String(body.industry ?? ""));
        if (body.watch === true) opened.watch = true;
        if (carried) opened.billAt = carried;
        opened.audit = sealTrail(opened.audit);
        await writeLedger(opened, scope);
        ledgerOut = opened;
      }
      await writeCompany(book, scope);
      const told = ledgerOut ?? (await readLedger(scope));
      await tellIfNew(await alertCompany(person.id, scope), priorAlerts, ceoAlerts(told)).catch(() => undefined);
      return { book, ledger: ledgerOut };
    }));
    if ("error" in company) return Response.json({ error: company.error }, { status: 400 });
    return Response.json({ company: hideInvoiceNumbers(company.book, person.role), ledger: company.ledger, checked });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The record did not open.";
    if (message.startsWith("The record")) return Response.json({ error: message }, { status: 503 });
    throw error;
  }
}

function addInvoiceList(book: CompanyBook, rows: InvoiceRow[], extraGoods: string[], filedBy: string): { ok: CompanyBook; count: number } | { error: string } {
  const words = [...goodsWords(), ...extraGoods];
  let next = book;
  let count = 0;
  for (const row of rows) {
    if (next.payments.some((payment) => payment.invoice.toLowerCase() === row.invoice.toLowerCase())) {
      return { error: `${row.invoice} is already a bill. The list was not brought in.` };
    }
    if (sameLegalName(row.vendorName, next.name)) return { error: `${row.vendorName} is your own company. That row stays out.` };
    if (!words.some((word) => word.length >= 3 && row.purpose.toLowerCase().includes(word.toLowerCase()))) {
      return { error: `${row.invoice} does not name the goods. Use one of these words: ${words.join(", ")}.` };
    }
    const sameAccount = next.vendors.find((vendor) => vendor.accountNumber.replace(/\s+/g, "").toUpperCase() === row.account);
    if (sameAccount && sameAccount.name.toLowerCase() !== row.vendorName.toLowerCase()) {
      return { error: `${row.account} is already ${sameAccount.name}. It was not given to ${row.vendorName}.` };
    }
    const id = randomBytes(4).toString("hex");
    const vendor: Vendor = sameAccount ?? {
      id: `co-${id}`,
      name: row.vendorName,
      cac: "Not on file",
      tin: "",
      tinValid: false,
      incorporated: "",
      firstPaid: todayStamp(),
      shelf: false,
      bank: "Not on file",
      accountName: row.accountName,
      accountNumber: row.account,
      directors: "",
      historicalPaid: 0,
      world: { state: "unreachable", note: "The global register did not answer. Nothing was assumed." },
    };
    const payment: Payment = {
      id: `bill-${id}`,
      vendorId: vendor.id,
      amount: row.amount,
      purpose: row.purpose,
      requestedBy: filedBy,
      site: row.site,
      po: null,
      poAmount: null,
      invoice: row.invoice,
      needsField: true,
      splitGroup: null,
      date: todayStamp(),
      qty: undefined,
      currency: row.currency,
    };
    next = { ...next, vendors: sameAccount ? next.vendors : [...next.vendors, vendor], payments: [...next.payments, payment] };
    count += 1;
  }
  return { ok: next, count };
}

function addBill(book: CompanyBook, bill: NonNullable<{
  vendorName?: string;
  bank?: string;
  accountName?: string;
  accountNumber?: string;
  directors?: string;
  amount?: number;
  purpose?: string;
  requestedBy?: string;
  site?: string;
  invoice?: string;
  needsField?: boolean;
  qty?: number;
  tin?: string;
  incorporated?: string;
  currency?: string;
}>, checked: WorldHit | null, extraGoods: string[], filedBy = "", ng: NgHit | null = null): { ok: CompanyBook } | { error: string } {
  const vendorName = clean(bill.vendorName, 80);
  const purpose = clean(bill.purpose, 120);
  const invoice = clean(bill.invoice, 40);
  const requestedBy = filedBy || clean(bill.requestedBy, 80);
  const amount = Number(bill.amount);
  if (vendorName.length < 2) return { error: "Write the vendor's name." };
  if (purpose.length < 8) return { error: "Write what this bill is for." };
  if (invoice.length < 2) return { error: "Write the invoice number." };
  if (requestedBy.length < 2) return { error: "Write who asked for it." };
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000_000) return { error: "Write the amount as a whole number. It is not rounded." };
  const currency = clean(bill.currency, 3).toUpperCase();
  if (currency && !["NGN", "USD", "EUR", "GBP", "CNY", "HKD"].includes(currency)) return { error: "That currency is not on the list. Nothing was converted." };
  const qty = Number(bill.qty);
  if (!Number.isInteger(qty) || qty <= 0 || qty > 1_000_000_000) return { error: "Write how many. A bill with no quantity is not priced." };
  const words = [...goodsWords(), ...extraGoods];
  if (!words.some((word) => word.length >= 3 && purpose.toLowerCase().includes(word.toLowerCase()))) {
    return { error: `Name the goods with one of these words: ${words.join(", ")}.` };
  }
  const accountName = clean(bill.accountName, 80);
  const accountNumber = clean(bill.accountNumber, 34).replace(/\s+/g, "").toUpperCase();
  const accountOk = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(accountNumber) || /^\d{8,34}$/.test(accountNumber);
  if (bill.needsField === false) return { error: "A bill cannot be marked as not arriving. That switch was not saved." };
  if (accountName.length < 2) return { error: "Write the name on the bank account." };
  if (!accountOk) return { error: "Write the account as the bank has it. An account that does not fit is not shortened." };
  if (sameLegalName(vendorName, book.name)) return { error: "This vendor is your own company. That payment stays out." };
  const id = randomBytes(4).toString("hex");
  const openedOn = ng?.opened || "";
  const vendor: Vendor = {
    id: `co-${id}`,
    name: vendorName,
    cac: ng?.rc || "Not on file",
    tin: ng?.tin || "",
    tinValid: false,
    incorporated: openedOn,
    firstPaid: todayStamp(),
    shelf: shelfFromDates(openedOn, todayStamp()) === true,
    bank: clean(bill.bank, 40) || "Not on file",
    accountName,
    accountNumber,
    directors: "",
    historicalPaid: 0,
    world: checked ?? { state: "unreachable", note: "The global register did not answer. Nothing was assumed." },
    ...(ng ? { ng } : {}),
  };
  const payment: Payment = {
    id: `bill-${id}`,
    vendorId: vendor.id,
    amount,
    purpose,
    requestedBy,
    site: clean(bill.site, 40) || "Yard",
    po: null,
    poAmount: null,
    invoice,
    needsField: true,
    splitGroup: null,
    date: todayStamp(),
    qty,
    ...(currency ? { currency: currency as Payment["currency"] } : {}),
  };
  return { ok: { ...book, vendors: [...book.vendors, vendor], payments: [...book.payments, payment] } };
}
