import type { Payment, Vendor } from "./ledger";

// How a company's own bill, and the vendor behind it, go into the book. The server and the copy kept on a
// device both use this one function, so a bill filed with no signal is the same bill after it syncs.

export type BillInput = {
  vendorName?: string;
  bank?: string;
  accountName?: string;
  accountNumber?: string;
  directors?: string;
  tin?: string;
  cac?: string;
  po?: string;
  poAmount?: number;
  amount?: number;
  purpose?: string;
  requestedBy?: string;
  site?: string;
  invoice?: string;
  needsField?: boolean;
};

export function clean(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

const loose = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * A tax number has the right shape: 8 to 14 digits, with or without a dash. This is the shape and nothing more.
 * Mavren does not ask the tax office. The screen says so.
 */
export function tinLooksRight(tin: string): boolean {
  if (!/^[\d-]+$/.test(tin)) return false;
  const digits = tin.replace(/-/g, "").length;
  return digits >= 8 && digits <= 14;
}

export function addBill<T extends { vendors: Vendor[]; payments: Payment[] }>(
  book: T,
  bill: BillInput,
  id: string,
  live: boolean,
  today: string,
): { ok: T } | { error: string } {
  const vendorName = clean(bill.vendorName, 80);
  const purpose = clean(bill.purpose, 120);
  const invoice = clean(bill.invoice, 40);
  const requestedBy = clean(bill.requestedBy, 80);
  const amount = Number(bill.amount);
  const bank = clean(bill.bank, 40);
  const accountName = clean(bill.accountName, 80);
  const accountNumber = clean(bill.accountNumber, 20).replace(/\D/g, "").slice(0, 20);
  const tin = clean(bill.tin, 24);
  const po = clean(bill.po, 30);
  const poAmount = Number(bill.poAmount);

  if (vendorName.length < 2) return { error: "Write the vendor's name." };
  if (purpose.length < 8) return { error: "Write what this bill is for." };
  if (invoice.length < 2) return { error: "Write the invoice number." };
  if (requestedBy.length < 2) return { error: "Write who asked for it." };
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000_000) return { error: "Write the amount in naira, as a whole number." };
  if (live) {
    // A real book needs the bank details. Without them the shared-account check has nothing to compare.
    if (bank.length < 2) return { error: "Write the vendor's bank." };
    if (accountName.length < 2) return { error: "Write the name on the vendor's bank account." };
  }
  if (accountNumber && accountNumber.length !== 10) return { error: "A Nigerian bank account number is 10 digits." };
  if (live && !accountNumber) return { error: "Write the vendor's 10-digit account number." };
  if (po && (!Number.isInteger(poAmount) || poAmount <= 0)) return { error: "Write the amount on the purchase order, as a whole number." };

  // The same vendor billing again is the same vendor: same account, same name. The same account under a different
  // name is not, and stays a separate vendor so the shared-account rule can see it.
  const known = accountNumber
    ? book.vendors.find((vendor) => vendor.accountNumber === accountNumber && loose(vendor.name) === loose(vendorName))
    : undefined;

  const vendor: Vendor =
    known ?? {
      id: `co-${id}`,
      name: vendorName,
      cac: clean(bill.cac, 20) || "Not on file",
      tin: tin || "Not on file",
      tinValid: tin ? tinLooksRight(tin) : false,
      incorporated: "Not on file",
      firstPaid: today,
      shelf: false,
      bank: bank || "Not on file",
      accountName: accountName || vendorName,
      accountNumber: accountNumber || `co${id}`,
      directors: clean(bill.directors, 80) || "Not on file",
      historicalPaid: 0,
    };

  const payment: Payment = {
    id: `bill-${id}`,
    vendorId: vendor.id,
    amount,
    purpose,
    requestedBy,
    site: clean(bill.site, 40) || "Yard",
    po: po || null,
    poAmount: po ? poAmount : null,
    invoice,
    needsField: bill.needsField !== false,
    splitGroup: null,
    date: today,
  };
  return {
    ok: {
      ...book,
      vendors: known ? book.vendors : [...book.vendors, vendor],
      payments: [...book.payments, payment],
    },
  };
}
