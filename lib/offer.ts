import { BRAND } from "./brand";
export type Customer = "small" | "contractor" | "oil" | "group";
export type Volume = "under" | "mid" | "over";
export type Billing = "year" | "month";

export const BILLING: { id: Billing; name: string; says: string }[] = [
  { id: "year", name: "Pay once a year", says: "Paid once a year." },
  { id: "month", name: "Pay every month", says: "Paid every month. The fee follows the same measures as the yearly plan." },
];

export const CUSTOMERS: { id: Customer; name: string; buy: string }[] = [
  { id: "small", name: "A small industrial company", buy: "One annual fee for the whole company." },
  { id: "contractor", name: "A medium oil contractor", buy: "The annual fee, and the work to put it in." },
  { id: "oil", name: "A large oil company", buy: "A contract for the company." },
  { id: "group", name: "A group with many sites", buy: "One licence for every site." },
];

export const VOLUME: { id: Volume; name: string }[] = [
  { id: "under", name: "Under ₦1 billion a year" },
  { id: "mid", name: "₦1 billion to ₦10 billion a year" },
  { id: "over", name: "Above ₦10 billion a year" },
];

export const MOVES = [
  "How many sites are open.",
  "How many companies are in the group.",
  "How much money moves in a year, as a band.",
  "Which other books must be joined.",
  "How much help is needed to put it in and keep it.",
];

export const NOT_A_CUT = "The fee is not a cut of money stopped. Stopping more does not raise the bill.";

export const PROMISE =
  `${BRAND} does not claim fraud is gone. It holds a payment until someone who did not request it has seen the work, and the vendor is not tied to staff.`;

// What is true for a large group. It does not say a balance sheet is safe.
export const SCALE = [
  "A very large company is not protected by installing this app. Its bank, its own ledger and its auditors stay. This door sits in front of the payment, on the paper those systems do not see.",
  "A. One gate, for two weeks. The owner opens the next gate. An officer cannot.",
  "B. The payment file contains only a released bill, in the currency of that book, in the form a bank already uploads. The owner seals it. A debit that was not in the seal is outside the file. Until the bank will take no other file, a transfer typed at the bank can still leave. This build does not plug into the bank.",
  "C. Each plant is named with the account it pays from, and the owner sees one list. A second legal company is still its own book.",
  "A gate ticket is a number a person typed. It is not the yard. A price ceiling is the number the owner set. It is not the market. A CAC line is the owner saying he checked. It is not the registry. A false count, a price he himself approves, or the house device together with the code and the phone, can still move money.",
];

export function offerLine(customer: Customer, sites: number, companies: number, volume: Volume, billing: Billing = "year"): string {
  const plan = BILLING.find((item) => item.id === billing) ?? BILLING[0];
  const kind = CUSTOMERS.find((item) => item.id === customer) ?? CUSTOMERS[0];
  const band = VOLUME.find((item) => item.id === volume) ?? VOLUME[0];
  const siteCount = Math.max(1, Math.min(99, Math.floor(Number.isFinite(sites) ? sites : 1) || 1));
  const companyCount = Math.max(1, Math.min(99, Math.floor(Number.isFinite(companies) ? companies : 1) || 1));
  const siteWord = siteCount === 1 ? "site" : "sites";
  const companyWord = companyCount === 1 ? "company" : "companies";
  return `${kind.name}. ${siteCount} ${siteWord}. ${companyCount} ${companyWord}. ${band.name}. ${kind.buy} ${plan.says} ${NOT_A_CUT}`;
}
