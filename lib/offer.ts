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
  "How many people hold a chair. Each company has its own chairs and its own codes. The first install includes 60 chairs for a company. Further chairs are on the licence.",
  "How much money moves in a year, as a band.",
  "Which other books must be joined.",
  "How much help is needed to put it in and keep it.",
];

export const NOT_A_CUT = "The fee is not a cut of money stopped. Stopping more does not raise the bill.";

export const PROMISE =
  `${BRAND} does not claim fraud is gone. It holds a payment until someone who did not request it has seen the work, and the vendor is not tied to staff.`;

// What is true for a large group. It does not say a balance sheet is safe.
export const SCALE = [
  "The door holds a payment until a second person has seen it, then seals a file the bank can upload. The group's ledger and the bank stay in place. This is the check in front of them.",
  "A. One gate, for two weeks. The owner opens the next gate. An officer cannot.",
  "B. The payment file contains only a released bill, in that bill's currency, in the form a bank already uploads. Finance may seal it when every bill is at or under the line. A bill over the line is sealed by the owner. The account pays only that file once the bank confirms it. This build does not plug into the bank.",
  "C. Each company is its own book. The owner sees every company on one list. Finance works in the company that is open.",
  "A typed CAC number, tax number, director, year, or gate count is not saved as a check and does not pass. Only what the public search returned can pass. A bill cannot be marked as not arriving. Two people agreeing on a count does not show the goods are there. Only the owner releases that bill, and the note is kept.",
  "D. Pace stays off until the owner turns it on. Then finance may release a clean bill under the line the same day. A red bill still waits. The letter to the bank asks the account to pay only the sealed file. Until the bank confirms that in writing, a person can still pay around it.",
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
