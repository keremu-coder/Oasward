export type Role = "chairman" | "finance" | "procurement" | "site" | "witness" | "counter";

import { BRAND } from "./brand";
import { accountFits, billMoney, keepAnswer, keepExit, keepPass, makeExit, makePass, orderFlag, outsideLines, PAY_CURRENCIES, payCurrency, payFilePain, referenceFits, sealFor, statementCoversBill, cleanBankLines, cleanOrders, reflect, type BankAnswer, type BankLine, type Exit, type OrderLine, type Pass, type PayCurrency, type PayInstruction } from "./bank";
import { priceCreep, registerNote, sameLegalName, unitLeak, type WorldHit } from "./world";
export type Severity = "hard" | "proof" | "note";

export type Flag = {
  code: string;
  title: string;
  detail: string;
  severity: Severity;
};

export type Vendor = {
  id: string;
  name: string;
  cac: string;
  tin: string;
  tinValid: boolean;
  incorporated: string;
  firstPaid: string;
  shelf: boolean;
  bank: string;
  accountName: string;
  accountNumber: string;
  directors: string;
  historicalPaid: number;
  world?: WorldHit;
  ng?: { state: "active" | "inactive" | "absent" | "unreachable"; name?: string; rc?: string; status?: string; opened?: string; tin?: string; note: string };
};

export type Payment = {
  id: string;
  vendorId: string;
  amount: number;
  purpose: string;
  requestedBy: string;
  site: string;
  po: string | null;
  poAmount: number | null;
  invoice: string;
  needsField: boolean;
  splitGroup: string | null;
  date: string;
  qty?: number;
  currency?: PayCurrency;
};

export type Proof = { at: string; by: string; enteredBy?: Role | "sample"; qty?: number };
export type Measure = { by: string; qty: number; at: string };
export type Decision = { at: string; by: Role; override: boolean; reason: string };
export type Audit = { id: string; at: string; actor: string; text: string; tone: "alert" | "ok" | "mute"; link?: string };
export type Report = { id: string; at: string; body: string; receipt: string };

export type VendorOk = { family: boolean; papers: boolean; invoice: boolean; account: boolean };

export type BankList = { week: string; count: number; total: number };

export type Ledger = {
  role: Role;
  line: number;
  released: Record<string, Decision>;
  rejected: Record<string, Decision>;
  proofs: Record<string, Proof>;
  reports: Report[];
  audit: Audit[];
  kin: Record<string, string>;
  industry: string;
  rollout: number;
  frozen?: boolean;
  /** Shown only: the database freeze could not be read ("unknown"), or it disagrees with `frozen` ("mismatch"). Never saved. */
  freezeNote?: "unknown" | "mismatch";
  bankList?: BankList;
  paid?: Record<string, string>;
  witness?: Record<string, string>;
  vendorOk?: Record<string, VendorOk>;
  related?: string[];
  relatedSet?: boolean;
  goods?: string[];
  counts?: Record<string, string[]>;
  /** What each gate counter typed, without the invoice number in front of them. */
  measured?: Record<string, Measure[]>;
  /** The minute the bill was filed. Used only to see whether the count was typed with it. */
  billAt?: Record<string, string>;
  bankLines?: BankLine[];
  orders?: OrderLine[];
  /** Every other way money can leave. Empty, once signed, means the payment file is the only way. */
  exits?: Exit[];
  exitsSet?: boolean;
  /** A pass written before the bank app or a branch is used. */
  passes?: Pass[];
  /** What the bank wrote back about a debit this book did not expect. */
  answers?: Record<string, BankAnswer>;
  /** The day a statement was pasted, even when it had no new line. */
  seenOn?: string;
  /** Set by the paste. The server writes seenOn and drops this. */
  look?: boolean;
  watch?: boolean;
  plants?: Plant[];
  ceilings?: Ceiling[];
  tickets?: Record<string, Ticket>;
  registry?: Record<string, RegistryMark>;
  currency?: PayCurrency;
  issued?: IssuedFile;
  seals?: Partial<Record<PayCurrency, IssuedFile>>;
  /** Each way money can leave without this file. Shut or left open on purpose. */
  ways?: Partial<Record<Way, "shut" | "open">>;
  standing?: StandingOrder[];
  /** The reference the bank wrote back. Not proof the account obeys it. */
  bankAck?: { ref: string; at: string };
  /** The other seat marks the sealed file as handed to the bank. */
  handRef?: string;
  handCurrency?: PayCurrency;
  issue?: boolean;
  issueCurrency?: PayCurrency;
  deputySeal?: boolean;
  /** When on, finance may release a clean bill under the line. A red bill still waits. Default off. */
  pace?: boolean;
};

export type Plant = { id: string; name: string; account: string; bic?: string };
export type Ceiling = { goods: string; unitNaira: number; currency?: PayCurrency };
export type Ticket = { id: string; by: string };
export type RegistryMark = { rc: string; at: string };
export type IssuedFile = { at: string; ids: string[]; total: number; currency: PayCurrency; by?: Role; hand?: { at: string; ref: string; by: Role } };
export type Way = "app" | "branch" | "card" | "cheque";
export type StandingOrder = { id: string; name: string; account: string; amount: number; currency?: PayCurrency };

const WAYS: Way[] = ["app", "branch", "card", "cheque"];
const WAY_NAME: Record<Way, string> = { app: "the bank app", branch: "a branch", card: "a card", cheque: "a cheque" };

/** What is still unnamed. An open way is a fact, not a freeze: the owner already said it stays. */
export function doorGap(ledger: Ledger): string | null {
  const ways = ledger.ways ?? {};
  const missing = WAYS.filter((way) => ways[way] !== "shut" && ways[way] !== "open");
  if (missing.length) return "The bank app, a branch, a card, and a cheque are not named. Each can still pay.";
  return null;
}

/** Ways the owner left open on purpose. Naming them does not close them. */
export function doorsLeftOpen(ledger: Ledger): string | null {
  const ways = ledger.ways ?? {};
  const open = WAYS.filter((way) => ways[way] === "open");
  if (!open.length) return null;
  return `${open.map((way) => WAY_NAME[way]).join(", ")} can still pay without this file.`;
}

// New small lines were added at the end so LINES[1] stays NGN 50m; show them with LINES_BY_SIZE.
export const LINES = [20_000_000, 50_000_000, 100_000_000, 1_000_000, 5_000_000, 10_000_000] as const;
export const LINES_BY_SIZE: number[] = [...LINES].sort((a, b) => a - b);
export const SAMPLE_GONE = 10_400_000_000;
export const STORE_KEY = "mavren.ledger.v3";

export const ROLES: { id: Role; label: string; person: string; limit: string }[] = [
  {
    id: "chairman",
    label: "Chairman",
    person: "Chairman",
    limit: "You are the owner. Officers can all sign an officer’s bill. Those signatures are one hand. Yours is the other. An override stays in the record.",
  },
  {
    id: "finance",
    label: "Finance",
    person: "Amaka Briggs, finance controller",
    limit: "You may release a junior’s bill under the line. You cannot release an officer’s bill. You are one of them.",
  },
  {
    id: "procurement",
    label: "Procurement",
    person: "Chinedu Okoro, head of procurement",
    limit: "You can request. You cannot release. Vendors tied to your family stay frozen.",
  },
  {
    id: "site",
    label: "Site",
    person: "Tunde Bakare, Eleme and Trans Amadi",
    limit: "You confirm what arrived. A confirmation does not pay the bill, even when every officer has signed.",
  },
  {
    id: "counter",
    label: "Gate counter",
    person: "A gate counter on the owner's list",
    limit: "You count what arrived, under your own name. You cannot request or release money, and nobody can file a count for you.",
  },
  {
    id: "witness",
    label: "Witness",
    person: "Unnamed worker",
    limit: "You can speak. No name is stored. Only the chairman reads the note.",
  },
];

export const LAWS = [
  { n: "01", title: "Two different hands", body: "The person who requests a payment cannot be the person who releases it." },
  { n: "02", title: "Proof before money", body: "Someone who is not an officer counts what arrived. An officer’s signature on the yard book is paper. Pay does not invent a count." },
  { n: "03", title: "No family on the invoice", body: "A director or a bank account tied to staff freezes the vendor." },
  { n: "04", title: "Splits are one bill", body: "Invoices parked just under the chairman line are added together." },
  {
    n: "05",
    title: "Officers are one hand",
    body: "The top officials can all sign. Those signatures are still one signature. Only the owner releases an officer’s bill.",
  },
];

export const OFFICERS: { name: string; seat: string }[] = [
  { name: "Chinedu Okoro", seat: "Procurement" },
  { name: "Amaka Briggs", seat: "Finance" },
  { name: "Tunde Bakare", seat: "Site" },
  { name: "Bisi Adeniran", seat: "Operations" },
  { name: "Hauwa Sule", seat: "Administration" },
  { name: "Emeka Nwosu", seat: "Engineering" },
  { name: "Kunle Danjuma", seat: "General manager" },
];

export function isOfficer(name: string): boolean {
  if (box().live) return box().officers.includes(name);
  return OFFICERS.some((officer) => officer.name === name);
}

export const COUNTERS: { name: string; seat: string }[] = [
  { name: "Ibrahim Musa", seat: "Eleme gate" },
  { name: "Fatima Lawal", seat: "Bonny gate" },
];

export function isCounter(name: string): boolean {
  if (box().live) return box().counters.includes(name);
  return COUNTERS.some((counter) => counter.name === name);
}

const KIN: Record<string, string> = {
  creekline: "Director Ifeanyi Okoro is the brother-in-law of Chinedu Okoro, who requested the payment.",
  deltafoam: "Director Ifeanyi Okoro also owns Creekline. He is Chinedu Okoro’s brother-in-law.",
  bunkers: "Director Samuel Briggs shares a family name with Amaka Briggs, the finance controller. She sits on the officer ring that would release this.",
  swifthands: "Director Sadiq Sule is the brother of Hauwa Sule, who runs administration and raised this payroll.",
};

export const VENDORS: Vendor[] = [
  {
    id: "creekline",
    name: "Creekline Haulage Ltd",
    cac: "RC 1844201",
    tin: "22148831-0001",
    tinValid: true,
    incorporated: "12 Nov 2023",
    firstPaid: "26 Nov 2023",
    shelf: true,
    bank: "GTBank",
    accountName: "Ifeanyi Okoro",
    accountNumber: "0128844310",
    directors: "Ifeanyi Okoro",
    historicalPaid: 4_600_000_000,
  },
  {
    id: "deltafoam",
    name: "DeltaFoam Supplies Ltd",
    cac: "RC 1902288",
    tin: "22190334-0001",
    tinValid: true,
    incorporated: "2 Feb 2024",
    firstPaid: "18 Feb 2024",
    shelf: true,
    bank: "GTBank",
    accountName: "Ifeanyi Okoro",
    accountNumber: "0128844310",
    directors: "Ifeanyi Okoro",
    historicalPaid: 2_100_000_000,
  },
  {
    id: "harborlight",
    name: "Harborlight Technical Services",
    cac: "RC 992110",
    tin: "00912-INVALID",
    tinValid: false,
    incorporated: "1 Jun 2022",
    firstPaid: "14 Jun 2022",
    shelf: false,
    bank: "Access",
    accountName: "Harborlight Technical Services",
    accountNumber: "2041198834",
    directors: "Peter Grant — no matching identity on file",
    historicalPaid: 3_700_000_000,
  },
  {
    id: "primewell",
    name: "PrimeWell Coatings Ltd",
    cac: "RC 441208",
    tin: "10442218-0001",
    tinValid: true,
    incorporated: "18 Apr 2009",
    firstPaid: "2 Aug 2011",
    shelf: false,
    bank: "Zenith",
    accountName: "PrimeWell Coatings Ltd",
    accountNumber: "0011223344",
    directors: "Adaeze Okonkwo",
    historicalPaid: 890_000_000,
  },
  {
    id: "sahel",
    name: "Sahel Catering PH Ltd",
    cac: "RC 772441",
    tin: "18832001-0001",
    tinValid: true,
    incorporated: "9 Sep 2016",
    firstPaid: "1 Dec 2016",
    shelf: false,
    bank: "UBA",
    accountName: "Sahel Catering PH Ltd",
    accountNumber: "2200188341",
    directors: "Fatima Bello",
    historicalPaid: 64_000_000,
  },
  {
    id: "bunkers",
    name: "Bonny Marine Bunkers Ltd",
    cac: "RC 610992",
    tin: "15500912-0001",
    tinValid: true,
    incorporated: "3 Mar 2014",
    firstPaid: "20 May 2014",
    shelf: false,
    bank: "Fidelity",
    accountName: "BMB Trading",
    accountNumber: "5600127781",
    directors: "Samuel Briggs",
    historicalPaid: 410_000_000,
  },
  {
    id: "diesel",
    name: "Eleme Diesel Pool",
    cac: "RC 833001",
    tin: "20114480-0001",
    tinValid: true,
    incorporated: "11 Jan 2018",
    firstPaid: "4 Apr 2018",
    shelf: false,
    bank: "FCMB",
    accountName: "Eleme Diesel Pool",
    accountNumber: "7782100455",
    directors: "Cooperative — three named officers, none on staff",
    historicalPaid: 120_000_000,
  },
  {
    id: "swifthands",
    name: "Swift Hands Labour Ltd",
    cac: "RC 2011440",
    tin: "23310018-0001",
    tinValid: true,
    incorporated: "4 Aug 2024",
    firstPaid: "19 Aug 2024",
    shelf: true,
    bank: "Opay",
    accountName: "Sadiq Sule",
    accountNumber: "9011442201",
    directors: "Sadiq Sule",
    historicalPaid: 640_000_000,
  },
  {
    id: "brightmop",
    name: "Brightmop Services Ltd",
    cac: "RC 388210",
    tin: "10028841-0001",
    tinValid: true,
    incorporated: "2 May 2011",
    firstPaid: "14 Jul 2011",
    shelf: false,
    bank: "UBA",
    accountName: "Brightmop Services Ltd",
    accountNumber: "2100457781",
    directors: "Mary Okon",
    historicalPaid: 86_000_000,
  },
  {
    id: "bonnyline",
    name: "Bonny Line Logistics Ltd",
    cac: "RC 2291004",
    tin: "24410088-0001",
    tinValid: true,
    incorporated: "2 Oct 2026",
    firstPaid: "10 Nov 2026",
    shelf: false,
    bank: "Access",
    accountName: "Bonny Line Logistics Ltd",
    accountNumber: "0091442208",
    directors: "Adaeze Nwankwo",
    historicalPaid: 0,
  },
  {
    id: "atumafuel",
    name: "Atuma Fuel Services Ltd",
    cac: "RC 1552201",
    tin: "18820041-0001",
    tinValid: true,
    incorporated: "9 Mar 2019",
    firstPaid: "2 Jun 2019",
    shelf: false,
    bank: "Zenith",
    accountName: "Atuma Fuel Services Ltd",
    accountNumber: "1019982104",
    directors: "Ebi Atuma",
    historicalPaid: 40_000_000,
  },
  {
    id: "warrafuel",
    name: "Warra Fuel Mart Ltd",
    cac: "RC 1664308",
    tin: "19004421-0001",
    tinValid: true,
    incorporated: "14 Jan 2020",
    firstPaid: "3 Mar 2020",
    shelf: false,
    bank: "UBA",
    accountName: "Warra Fuel Mart Ltd",
    accountNumber: "2201983341",
    directors: "Ini Warra",
    historicalPaid: 28_000_000,
  },
];

export const PAYMENTS: Payment[] = [
  {
    id: "HK-4418",
    vendorId: "harborlight",
    amount: 49_750_000,
    purpose: "Pipeline inspection, Bonny terminal",
    requestedBy: "Chinedu Okoro",
    site: "Bonny terminal",
    po: null,
    poAmount: null,
    invoice: "HL-8841",
    needsField: true,
    splitGroup: "harbor-nov",
    date: "2026-11-02",
  },
  {
    id: "HK-4419",
    vendorId: "harborlight",
    amount: 49_600_000,
    purpose: "Corrosion survey, Onne jetty",
    requestedBy: "Chinedu Okoro",
    site: "Onne jetty",
    po: null,
    poAmount: null,
    invoice: "HL-8842",
    needsField: true,
    splitGroup: "harbor-nov",
    date: "2026-11-04",
  },
  {
    id: "CK-2201",
    vendorId: "creekline",
    amount: 22_400_000,
    purpose: "Haulage of casing to Bonny",
    requestedBy: "Chinedu Okoro",
    site: "Bonny terminal",
    po: "PO-8841",
    poAmount: 22_400_000,
    invoice: "CK-190",
    needsField: true,
    splitGroup: null,
    date: "2026-11-06",
  },
  {
    id: "DF-1184",
    vendorId: "deltafoam",
    amount: 8_750_000,
    purpose: "Foam chemical, Trans Amadi yard",
    requestedBy: "Chinedu Okoro",
    site: "Trans Amadi",
    po: "PO-8844",
    poAmount: 8_750_000,
    invoice: "DF-077",
    needsField: true,
    splitGroup: null,
    date: "2026-11-06",
  },
  {
    id: "SC-3302",
    vendorId: "sahel",
    amount: 6_400_000,
    purpose: "Crew feeding, Eleme, 30 days",
    requestedBy: "Hauwa Sule",
    site: "Eleme flow station",
    po: "PO-9012",
    poAmount: 6_400_000,
    invoice: "SC-441",
    needsField: true,
    splitGroup: null,
    date: "2026-11-07",
  },
  {
    id: "BM-7740",
    vendorId: "bunkers",
    amount: 18_200_000,
    purpose: "AGO bunkers, Onne jetty",
    requestedBy: "Bisi Adeniran",
    site: "Onne jetty",
    po: "PO-9020",
    poAmount: 11_000_000,
    invoice: "BM-220",
    needsField: true,
    splitGroup: null,
    date: "2026-11-07",
  },
  {
    id: "PW-0901",
    vendorId: "primewell",
    amount: 4_150_000,
    purpose: "Coating patch kit, Trans Amadi",
    requestedBy: "Emeka Nwosu",
    site: "Trans Amadi",
    po: "PO-9100",
    poAmount: 4_150_000,
    invoice: "PW-018",
    needsField: true,
    splitGroup: null,
    date: "2026-11-08",
  },
  {
    id: "PW-0902",
    vendorId: "primewell",
    amount: 120_000_000,
    purpose: "Bonny jetty recoating",
    requestedBy: "Emeka Nwosu",
    site: "Bonny terminal",
    po: "PO-9101",
    poAmount: 120_000_000,
    invoice: "PW-019",
    needsField: true,
    splitGroup: null,
    date: "2026-11-08",
  },
  {
    id: "ED-4410",
    vendorId: "diesel",
    amount: 2_800_000,
    purpose: "Generator diesel, Eleme",
    requestedBy: "Bisi Adeniran",
    site: "Eleme flow station",
    po: "PO-9202",
    poAmount: 2_800_000,
    invoice: "ED-090",
    needsField: true,
    splitGroup: null,
    date: "2026-11-09",
  },
  {
    id: "ED-4411",
    vendorId: "diesel",
    amount: 1_600_000,
    purpose: "PPE restock, Trans Amadi yard",
    requestedBy: "Tunde Bakare",
    site: "Trans Amadi",
    po: "PO-9208",
    poAmount: 1_600_000,
    invoice: "ED-091",
    needsField: true,
    splitGroup: null,
    date: "2026-11-09",
  },
  {
    id: "CK-2208",
    vendorId: "creekline",
    amount: 49_900_000,
    purpose: "Emergency security vehicles",
    requestedBy: "Chinedu Okoro",
    site: "Bonny terminal",
    po: null,
    poAmount: null,
    invoice: "CK-204",
    needsField: true,
    splitGroup: null,
    date: "2026-11-09",
  },
  {
    id: "NK-0144",
    vendorId: "diesel",
    amount: 750_000,
    purpose: "Hose and clamps, Eleme stores",
    requestedBy: "Ngozi Eze",
    site: "Eleme flow station",
    po: "PO-9301",
    poAmount: 750_000,
    invoice: "ED-102",
    needsField: true,
    splitGroup: null,
    date: "2026-11-10",
  },
  {
    id: "HR-220",
    vendorId: "swifthands",
    amount: 18_000_000,
    purpose: "Casual labour, 86 names, Eleme and Bonny",
    requestedBy: "Hauwa Sule",
    site: "Eleme flow station",
    po: null,
    poAmount: null,
    invoice: "SH-220",
    needsField: true,
    splitGroup: null,
    date: "2026-11-10",
  },
  {
    id: "CL-018",
    vendorId: "brightmop",
    amount: 3_200_000,
    purpose: "Camp cleaning, Bonny, November",
    requestedBy: "Kunle Danjuma",
    site: "Bonny terminal",
    po: "PO-9402",
    poAmount: 3_200_000,
    invoice: "BM-018",
    needsField: true,
    splitGroup: null,
    date: "2026-11-10",
  },
  {
    id: "EL-090",
    vendorId: "primewell",
    amount: 11_500_000,
    purpose: "Generator rewind, Eleme power house",
    requestedBy: "Emeka Nwosu",
    site: "Eleme flow station",
    po: "PO-9410",
    poAmount: 11_500_000,
    invoice: "PW-040",
    needsField: true,
    splitGroup: null,
    date: "2026-11-10",
  },
  {
    id: "BL-014",
    vendorId: "bonnyline",
    amount: 6_800_000,
    purpose: "Crew boat hire, Bonny, one week",
    requestedBy: "Chinedu Okoro",
    site: "Bonny terminal",
    po: "PO-9501",
    poAmount: 6_800_000,
    invoice: "BL-014",
    needsField: true,
    splitGroup: null,
    date: "2026-11-10",
  },
  {
    id: "DL-301",
    vendorId: "diesel",
    amount: 18_000_000,
    purpose: "Diesel, Eleme tanks, Monday",
    requestedBy: "Ngozi Eze",
    site: "Eleme flow station",
    po: "PO-9601",
    poAmount: 18_000_000,
    invoice: "ED-201",
    needsField: true,
    splitGroup: null,
    date: "2026-11-11",
  },
  {
    id: "DL-302",
    vendorId: "diesel",
    amount: 18_000_000,
    purpose: "Diesel, Eleme tanks, Tuesday",
    requestedBy: "Seyi Adamu",
    site: "Eleme flow station",
    po: "PO-9602",
    poAmount: 18_000_000,
    invoice: "ED-202",
    needsField: true,
    splitGroup: null,
    date: "2026-11-12",
  },
  {
    id: "DL-303",
    vendorId: "diesel",
    amount: 16_000_000,
    purpose: "Diesel, Eleme tanks, Wednesday",
    requestedBy: "Ngozi Eze",
    site: "Eleme flow station",
    po: "PO-9603",
    poAmount: 16_000_000,
    invoice: "ED-203",
    needsField: true,
    splitGroup: null,
    date: "2026-11-13",
  },
  {
    id: "DS-401",
    vendorId: "diesel",
    amount: 18_000_000,
    purpose: "Diesel, Eleme yard",
    requestedBy: "Ngozi Eze",
    site: "Eleme flow station",
    po: "PO-9701",
    poAmount: 18_000_000,
    invoice: "ZZ-1",
    needsField: true,
    splitGroup: null,
    date: "2026-11-16",
  },
  {
    id: "DS-402",
    vendorId: "atumafuel",
    amount: 18_000_000,
    purpose: "Diesel, Eleme yard",
    requestedBy: "Seyi Adamu",
    site: "Eleme flow station",
    po: "PO-9702",
    poAmount: 18_000_000,
    invoice: "AT-88",
    needsField: true,
    splitGroup: null,
    date: "2026-11-17",
  },
  {
    id: "DS-403",
    vendorId: "warrafuel",
    amount: 18_000_000,
    purpose: "Diesel, Eleme yard",
    requestedBy: "Halima Bello",
    site: "Eleme flow station",
    po: "PO-9703",
    poAmount: 18_000_000,
    invoice: "WF-3",
    needsField: true,
    splitGroup: null,
    date: "2026-11-18",
  },
  {
    id: "CB-501",
    vendorId: "primewell",
    amount: 24_000_000,
    purpose: "Power cable, Eleme",
    requestedBy: "Halima Bello",
    site: "Eleme flow station",
    po: "PO-9801",
    poAmount: 24_000_000,
    invoice: "PW-501",
    needsField: true,
    splitGroup: null,
    date: "2026-11-18",
  },
  {
    id: "FW-110",
    vendorId: "primewell",
    amount: 9_400_000,
    purpose: "Fitters and welders, flowline spool, Eleme yard",
    requestedBy: "Emeka Nwosu",
    site: "Eleme yard",
    po: "PO-9901",
    poAmount: 9_400_000,
    invoice: "PW-110",
    needsField: true,
    splitGroup: null,
    date: "2026-11-16",
  },
];

export const DEPARTMENTS = ["Offshore", "Loading", "Electrical", "People", "Cleaning", "Yard"] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const INDUSTRIES: { id: string; name: string; start: string; trades: string }[] = [
  { id: "oil", name: "Oil and gas", start: "The yard", trades: "Fitters and welders, riggers, scaffolders" },
  { id: "construction", name: "Construction", start: "The site store", trades: "Fitters and welders, masons, carpenters, steel fixers" },
  { id: "manufacturing", name: "Manufacturing", start: "The factory store", trades: "Fitters and welders, machinists, fabricators" },
  { id: "power", name: "Power", start: "The station store", trades: "Fitters and welders, linesmen, electricians" },
  { id: "mining", name: "Mining and solid minerals", start: "The pit store", trades: "Fitters and welders, plant operators" },
  { id: "cement", name: "Cement and building materials", start: "The plant store", trades: "Fitters and welders, kiln hands" },
  { id: "maritime", name: "Maritime and ports", start: "The quay", trades: "Fitters and welders, dockers, riggers" },
  { id: "aviation", name: "Aviation", start: "The hangar store", trades: "Fitters and welders" },
  { id: "water", name: "Water and waste", start: "The plant store", trades: "Fitters and welders, plant hands" },
  { id: "fishing", name: "Fishing", start: "The jetty store", trades: "Fitters and welders, deck hands" },
  { id: "agriculture", name: "Agriculture", start: "The farm store", trades: "Storekeepers, mechanics, fitters" },
  { id: "food", name: "Food and drink", start: "The store", trades: "Fitters, plant hands" },
  { id: "textiles", name: "Textiles and garments", start: "The cutting room", trades: "Fitters, mechanics" },
  { id: "timber", name: "Timber and furniture", start: "The timber yard", trades: "Fitters, carpenters" },
  { id: "transport", name: "Transport and logistics", start: "The yard", trades: "Fitters, mechanics, drivers" },
  { id: "trade", name: "Trade and distribution", start: "The warehouse", trades: "Storekeepers" },
  { id: "market", name: "Market trading (shops and stalls)", start: "The shop store", trades: "Shop managers, storekeepers, apprentices" },
  { id: "retail", name: "Retail and supermarkets", start: "The stockroom", trades: "Storekeepers, cashiers, stock counters" },
  { id: "telecoms", name: "Telecoms", start: "The warehouse", trades: "Riggers, electricians" },
  { id: "healthcare", name: "Healthcare", start: "The hospital store", trades: "Storekeepers, plant fitters" },
  { id: "hospitality", name: "Hospitality", start: "The hotel store", trades: "Storekeepers" },
  { id: "realestate", name: "Real estate", start: "The site store", trades: "Fitters and welders, masons" },
  { id: "education", name: "Education", start: "The bursary store", trades: "Storekeepers" },
  { id: "security", name: "Security", start: "The guard store", trades: "Storekeepers" },
  { id: "finance", name: "Financial services", start: "The office store", trades: "No field crew. A service bill still waits for the owner." },
  { id: "professional", name: "Professional services", start: "The office", trades: "A service bill still waits for the owner." },
  { id: "public", name: "Public works", start: "The site store", trades: "Fitters and welders, masons, plant operators" },
];

/**
 * How insider loss shows up in each kind of business, and the owner line that fits it.
 * Pain lines come from Nigerian reporting (CPPE 2026, ThisDay 2026, BusinessDay); see docs/MARKET_FIT.md.
 * Oasward watches money going OUT. Takings at a till are not covered, and the lines say so.
 */
export const SECTOR_NOTES: Record<string, { pain: string; line: number }> = {
  oil: { pain: "Split bills across look-alike vendors, inflated site costs, fuel and materials that never arrived, casual crew padded.", line: 50_000_000 },
  maritime: { pain: "Split bills across look-alike vendors, inflated costs, hired equipment paid above what was certified, casual crew padded.", line: 50_000_000 },
  manufacturing: { pain: "Inflated purchases, materials taken from the store, casual workers on the sheet who were never there.", line: 20_000_000 },
  construction: { pain: "Inflated costs and kickbacks, site materials taken, casual crews and hired plant paid twice.", line: 20_000_000 },
  hospitality: { pain: "Kitchen and housekeeping purchases inflated or taken, staff paid through a friendly vendor, repair bills for jobs not done.", line: 5_000_000 },
  market: { pain: "A shop boy or relative paid as a supplier, stock bought at a higher price than agreed, restock money that never reached the supplier.", line: 1_000_000 },
  retail: { pain: "Restock bills padded, a buyer favouring one vendor, stock written off that was taken. Takings at the till are not covered.", line: 5_000_000 },
  trade: { pain: "Orders to a vendor the buyer is tied to, prices that creep, goods short at the warehouse gate.", line: 10_000_000 },
  transport: { pain: "Fuel and repair bills for work not done, drivers pressed into false maintenance requests, a vendor tied to the fleet manager.", line: 10_000_000 },
  healthcare: { pain: "Drug and consumable purchases inflated, a vendor tied to the store, goods short at the store gate.", line: 10_000_000 },
  education: { pain: "Supplier bills padded, repairs paid and not done, bursary store goods short.", line: 5_000_000 },
};
export function sectorNote(id: string): { pain: string; line: number } {
  return SECTOR_NOTES[id] ?? { pain: "Bills to a vendor tied to the buyer, prices that creep, goods short at the gate, one person starting and finishing a payment.", line: 20_000_000 };
}

export const ROLLOUT: { week: string; open: Department[]; line: string }[] = [
  {
    week: "Weeks 1–2",
    open: ["Yard"],
    line: "Yard only. Fitters and welders are counted at this gate. Every other department is still on paper.",
  },
  {
    week: "Week 3",
    open: ["Yard", "Electrical", "Cleaning"],
    line: "Electrical and cleaning are on. Offshore stays on paper.",
  },
  {
    week: "Week 4",
    open: ["Yard", "Electrical", "Cleaning", "Loading", "People"],
    line: "Loading and people are on. Offshore is last.",
  },
  {
    week: "After 30 days",
    open: ["Yard", "Electrical", "Cleaning", "Loading", "People", "Offshore"],
    line: "Offshore is on. This is where the large money was. The habit is already proved.",
  },
];

const DEPARTMENT_OF: Record<string, Department> = {
  "HK-4418": "Offshore",
  "HK-4419": "Loading",
  "CK-2201": "Loading",
  "CK-2208": "Offshore",
  "DF-1184": "Yard",
  "SC-3302": "People",
  "BM-7740": "Offshore",
  "PW-0901": "Yard",
  "PW-0902": "Offshore",
  "ED-4410": "Electrical",
  "ED-4411": "People",
  "NK-0144": "Loading",
  "HR-220": "People",
  "CL-018": "Cleaning",
  "EL-090": "Electrical",
  "BL-014": "Offshore",
  "DL-301": "Loading",
  "DL-302": "Loading",
  "DL-303": "Loading",
  "DS-401": "Loading",
  "DS-402": "Loading",
  "DS-403": "Loading",
  "CB-501": "Electrical",
  "FW-110": "Yard",
};

export function departmentOf(p: Payment): Department {
  return DEPARTMENT_OF[p.id] ?? "Yard";
}

const TRADE: Record<string, string> = {
  "FW-110": "Fitters and welders",
};

export function tradeOf(p: Payment): string | null {
  return TRADE[p.id] ?? null;
}

export function industryById(id: string) {
  return INDUSTRIES.find((item) => item.id === id) ?? INDUSTRIES[0];
}

export function rolloutNow(ledger: Ledger) {
  const step = Math.min(ROLLOUT.length - 1, Math.max(0, ledger.rollout || 0));
  return { step, ...ROLLOUT[step] };
}

export function onThisStep(p: Payment, ledger: Ledger): boolean {
  if ((ledger.industry || "oil") !== "oil") return false;
  return rolloutNow(ledger).open.includes(departmentOf(p));
}

export function setIndustry(ledger: Ledger, id: string): { ok: Ledger } | { error: string } {
  const blocked = ownerOnly(ledger.role);
  if (blocked) return { error: blocked };
  if (!INDUSTRIES.some((item) => item.id === id)) return { error: "That industry is not on the list." };
  return { ok: { ...ledger, industry: id } };
}

export function setRollout(ledger: Ledger, step: number): { ok: Ledger } | { error: string } {
  const blocked = ownerOnly(ledger.role);
  if (blocked) return { error: blocked };
  if (!Number.isInteger(step) || step < 0 || step >= ROLLOUT.length) return { error: "That step is not on the plan." };
  return { ok: { ...ledger, rollout: step } };
}

function weekOf(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = utc.getUTCDay();
  utc.setUTCDate(utc.getUTCDate() + (weekday === 0 ? -6 : 1 - weekday));
  return utc.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const left = Date.parse(`${a}T00:00:00Z`);
  const right = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(left) || Number.isNaN(right)) return null;
  return Math.abs(left - right) / 86400000;
}

export function weekCeiling(p: Payment, ledger: Ledger): { over: boolean; kind: "vendor" | "department" | null; sum: number; count: number; name: string } {
  const vendor = weekSide(p, ledger, "vendor");
  if (vendor.over) return { over: true, kind: "vendor", sum: vendor.sum, count: vendor.count, name: vendorById(p.vendorId).name };
  const department = weekSide(p, ledger, "department");
  if (department.over) return { over: true, kind: "department", sum: department.sum, count: department.count, name: departmentOf(p) };
  return { over: false, kind: null, sum: 0, count: 0, name: "" };
}

function weekSide(p: Payment, ledger: Ledger, kind: "vendor" | "department"): { over: boolean; sum: number; count: number } {
  const week = weekOf(p.date);
  const group = listedPayments().filter((other) => {
    if (ledger.rejected[other.id]) return false;
    if (box().live) {
      const gap = daysBetween(other.date, p.date);
      if (gap === null || gap > 6) return false;
    } else if (weekOf(other.date) !== week) return false;
    if (kind === "vendor") return other.vendorId === p.vendorId;
    return departmentOf(other) === departmentOf(p);
  }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  let running = 0;
  let over = false;
  for (const item of group) {
    const before = running;
    running += item.amount;
    if (item.id !== p.id || group.length < 2) continue;
    if (before >= ledger.line || (before < ledger.line && running >= ledger.line)) over = true;
  }
  return { over, sum: running, count: group.length };
}

const GOODS = ["diesel", "cable", "coating", "haulage", "labour", "cleaning", "boat", "foam", "catering", "bunker", "hose", "generator"];

export function goodsWords(): string[] {
  return [...GOODS];
}

export function goodsOf(p: Payment, ledger?: Ledger): string {
  const text = p.purpose.toLowerCase();
  const list = [...GOODS, ...(ledger?.goods ?? [])].map((word) => word.toLowerCase()).filter((word) => word.length >= 3);
  return list.find((word) => text.includes(word)) ?? "other";
}

const LAST_PRICE: Record<string, number> = {
  cable: 20_000,
};

const UNITS: Record<string, number> = {
  "CB-501": 400,
};

export function priceJump(p: Payment): { goods: string; last: number; now: number } | null {
  const units = UNITS[p.id];
  const goods = goodsOf(p);
  const last = LAST_PRICE[goods];
  if (!units || !last) return null;
  const now = p.amount / units;
  if (now <= last * 2) return null;
  return { goods, last, now };
}

export function provenPrice(p: Payment, ledger: Ledger): { goods: string; last: number; now: number } | null {
  const known = priceJump(p);
  if (known) return known;
  const goods = goodsOf(p);
  if (goods === "other" || !p.qty || p.qty <= 0) return null;
  const now = p.amount / p.qty;
  const earlier: number[] = [];
  for (const other of listedPayments()) {
    if (other.id === p.id || ledger.rejected[other.id] || other.date > p.date) continue;
    if (goodsOf(other, ledger) !== goods || !other.qty || other.qty <= 0) continue;
    earlier.push(other.amount / other.qty);
  }
  const leak = unitLeak(now, earlier);
  if (!leak) return null;
  return { goods, last: Math.round(leak.last), now: Math.round(leak.now) };
}

export function sameGoods(p: Payment, ledger: Ledger): Payment[] {
  const goods = goodsOf(p);
  if (goods === "other") return [p];
  const week = weekOf(p.date);
  const group = listedPayments().filter((other) => {
    if (ledger.rejected[other.id]) return false;
    if (goodsOf(other, ledger) !== goods) return false;
    if (box().live) {
      const gap = daysBetween(other.date, p.date);
      return gap !== null && gap <= 6;
    }
    if (other.site !== p.site) return false;
    return weekOf(other.date) === week;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const vendors = new Set(group.map((item) => item.vendorId));
  if (vendors.size < 2) return [p];
  return group;
}

export function goodsLine(p: Payment, ledger: Ledger): string {
  const group = sameGoods(p, ledger);
  const vendors = new Set(group.map((item) => item.vendorId));
  if (group.length < 2 || vendors.size < 2) return plainLine(p, ledger);
  const sum = group.reduce((total, item) => total + item.amount, 0);
  const span = box().live ? "seven days" : "one week";
  return `${departmentOf(p)}. ${naira(sum)}. Same ${goodsOf(p, ledger)}, ${vendors.size} companies, ${span}.`;
}

export function morningRows(payments: Payment[], ledger: Ledger): Payment[] {
  const seen = new Set<string>();
  const rows: Payment[] = [];
  for (const payment of payments) {
    const group = sameGoods(payment, ledger);
    const vendors = new Set(group.map((item) => item.vendorId));
    if (vendors.size < 2) {
      rows.push(payment);
      continue;
    }
    const key = group.map((item) => item.id).join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(group[0]);
  }
  return rows;
}

export function plainLine(p: Payment, ledger: Ledger): string {
  const dept = departmentOf(p);
  const money = naira(p.amount);
  const trade = tradeOf(p);
  const head = trade ? `${dept}. ${trade}. ${money}` : `${dept}. ${money}`;
  const hard = flagsFor(p, ledger).find((flag) => flag.severity === "hard");
  if (hard) return `${head}. ${hard.title}.`;
  const status = statusOf(p, ledger);
  if (status === "needs-proof") return `${head}. Nobody outside the bosses has counted this.`;
  if (status === "needs-owner") return `${head}. The bosses signed it. Only you can pay it.`;
  if (status === "ready") return `${head}. A junior bill. Finance can pay it.`;
  return `${head}. ${statusLabel(status)}.`;
}

export const HISTORY = [
  { q: "Q3 24", left: 2100, held: 0 },
  { q: "Q4 24", left: 1760, held: 0 },
  { q: "Q1 25", left: 820, held: 190 },
  { q: "Q2 25", left: 310, held: 540 },
  { q: "Q3 25", left: 140, held: 610 },
  { q: "Q4 25", left: 90, held: 480 },
];

const SEED_AUDIT: Audit[] = [
  { id: "a1", at: "2025-03-03", actor: "Witness WR-1044", text: "Note opened case BR-19. No name was stored.", tone: "alert" },
  { id: "a2", at: "2025-03-04", actor: BRAND, text: "Froze Creekline Haulage and DeltaFoam Supplies. One account, one family.", tone: "alert" },
  { id: "a3", at: "2025-03-12", actor: BRAND, text: "Harborlight Technical failed its TIN check.", tone: "mute" },
  { id: "a4", at: "2025-04-02", actor: "Chairman", text: "Two-key rule on. Chairman line set at ₦50,000,000.", tone: "ok" },
  { id: "a5", at: "2026-11-09", actor: BRAND, text: "Twenty-four bills entered the queue, from every department. An officer’s bill cannot be released by another officer.", tone: "alert" },
];

const SEED_REPORTS: Report[] = [
  {
    id: "r1",
    at: "2025-03-03",
    receipt: "WR-1044",
    body: "The casing never reached Bonny. Creekline trucks turn at the yard gate. The procurement head and the driver know each other. Check who owns the company.",
  },
];

export const PRACTICE_NAME = "Bonny Reach Energy";

/** A named or live company is never filled with the practice book. An empty install still opens the practice book. */
export function ledgerForCompany(company: { name?: string; live?: boolean }, parsed: Partial<Ledger> | null | undefined): Ledger {
  const name = typeof company.name === "string" ? company.name.trim() : "";
  const real = company.live === true || (name !== "" && name !== PRACTICE_NAME);
  if (!parsed || typeof parsed !== "object" || !parsed.released || !parsed.kin) {
    if (real) throw new Error("The record did not open. Nothing was replaced.");
    return initialLedger();
  }
  return parsed as Ledger;
}

export function initialLedger(): Ledger {
  return {
    role: "chairman",
    line: 50_000_000,
    released: {},
    rejected: {},
    proofs: {
      "PW-0901": { at: "2026-11-08", by: "Tunde Bakare" },
      "PW-0902": { at: "2026-11-08", by: "Tunde Bakare" },
      "SC-3302": { at: "2026-11-09", by: "Ibrahim Musa" },
      "BL-014": { at: "2026-11-10", by: "Ibrahim Musa" },
      "ED-4410": { at: "2026-11-19", by: "Ibrahim Musa" },
      "DL-303": { at: "2026-11-13", by: "Ibrahim Musa" },
      "DS-401": { at: "2026-11-16", by: "Ibrahim Musa" },
      "DS-402": { at: "2026-11-17", by: "Ibrahim Musa" },
      "DS-403": { at: "2026-11-18", by: "Ibrahim Musa" },
      "CB-501": { at: "2026-11-18", by: "Ibrahim Musa" },
      "FW-110": { at: "2026-11-16", by: "Fatima Lawal" },
    },
    reports: SEED_REPORTS.map((r) => ({ ...r })),
    audit: SEED_AUDIT.map((a) => ({ ...a })),
    kin: {},
    industry: "oil",
    rollout: 0,
    frozen: false,
  };
}

/** A company that has just started. No practice bills, no practice history. */
export function companyLedger(name: string, line: number, industry: string): Ledger {
  const at = todayStamp();
  const trade = INDUSTRIES.some((item) => item.id === industry) ? industry : "trade";
  const ceiling = LINES.includes(line as (typeof LINES)[number]) ? line : LINES[1];
  return {
    role: "chairman",
    line: ceiling,
    released: {},
    rejected: {},
    proofs: {},
    reports: [],
    audit: [
      {
        id: `open-${at}`,
        at,
        actor: "Chairman",
        text: `${name} started. The practice bills are not this company. A bill is watched only after someone files it here. The bank still pays a debit this book did not write. Nothing leaves until the other ways out are named, or you sign that the payment file is the only way, and today's statement is pasted.`,
        tone: "ok",
      },
    ],
    kin: {},
    industry: trade,
    rollout: 0,
    frozen: false,
    watch: true,
  };
}

export function nairaFull(n: number): string {
  const sign = n < 0 ? "-" : "";
  const body = Math.round(Math.abs(n))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}₦${body}`;
}

export function naira(n: number): string {
  const sign = n < 0 ? "-" : "";
  const v = Math.abs(n);
  if (v >= 1_000_000_000) return `${sign}₦${trim(v / 1_000_000_000)}bn`;
  if (v >= 1_000_000) return `${sign}₦${trim(v / 1_000_000)}m`;
  return nairaFull(n);
}

function trim(x: number): string {
  const digits = x >= 100 ? 1 : 2;
  return x
    .toFixed(digits)
    .replace(/\.0+$/, "")
    .replace(/(\.\d)0$/, "$1");
}

export type Shelf = {
  live: boolean;
  name: string;
  vendors: Vendor[];
  payments: Payment[];
  officers: string[];
  counters: string[];
};

const shared: Shelf = { live: false, name: "", vendors: [], payments: [], officers: [], counters: [] };
let readShelf: () => Shelf = () => shared;

/** The server points this at one shelf per request. The phone keeps the single shared shelf. */
export function setShelfReader(read: () => Shelf): void {
  readShelf = read;
}

export function sharedShelf(): Shelf {
  return shared;
}

function box(): Shelf {
  return readShelf();
}

export function isLiveBook(): boolean {
  return box().live;
}

/** Practice bills stay in the tour. A company that has started sees only its own bills, even when there are none yet. */
export function useCompanyBooks(vendors: Vendor[], payments: Payment[], live = false) {
  const held = box();
  held.live = live;
  if (!live) held.name = "";
  held.vendors = [...vendors];
  held.payments = [...payments];
  if (!live) {
    held.officers = [];
    held.counters = [];
  }
}

export function useLiveNames(officers: string[], counters: string[]) {
  const held = box();
  held.officers = officers.filter(Boolean);
  held.counters = counters.filter(Boolean);
}

/** Loads one company into the rules. Seat ids match the door: finance, procurement, site, two counters. */
export function bindCompany(book: { name?: string; vendors?: Vendor[]; payments?: Payment[]; live?: boolean; seats?: Record<string, string> }) {
  const live = book.live === true;
  useCompanyBooks(book.vendors ?? [], book.payments ?? [], live);
  box().name = live ? book.name?.trim() ?? "" : "";
  if (!live) return;
  const seats = book.seats ?? {};
  useLiveNames(
    [seats.amaka, seats.chinedu, seats.tunde].filter((name): name is string => Boolean(name)),
    [seats.ibrahim, seats.fatima].filter((name): name is string => Boolean(name)),
  );
}

export function listedVendors(): Vendor[] {
  const held = box();
  if (held.live) return [...held.vendors];
  return held.vendors.length ? [...VENDORS, ...held.vendors] : VENDORS;
}

export function listedPayments(): Payment[] {
  const held = box();
  if (held.live) return [...held.payments];
  return held.payments.length ? [...PAYMENTS, ...held.payments] : PAYMENTS;
}

export function vendorById(id: string): Vendor {
  const v = listedVendors().find((item) => item.id === id);
  if (!v) throw new Error(`Unknown vendor ${id}`);
  return v;
}

export function paymentById(id: string): Payment {
  const p = listedPayments().find((item) => item.id === id);
  if (!p) throw new Error(`Unknown payment ${id}`);
  return p;
}

function namesMatch(legal: string, account: string): boolean {
  return sameLegalName(legal, account);
}

export type Band = "blocked" | "watch" | "cleared";

function kinOf(id: string, ledger?: Ledger): string | undefined {
  return ledger?.kin?.[id] || (box().live ? undefined : KIN[id]);
}

function tinWritten(tin: string): boolean {
  return /\d/.test(tin) && !/not on file|not written|not checked/i.test(tin);
}

/** True only when the public search returned the RC, the tax number, and the opening date. A typed value is not this. */
function nigeriaConfirmed(vendor: Vendor): boolean {
  const ng = vendor.ng;
  return Boolean(ng && ng.state === "active" && ng.rc && ng.tin && ng.opened);
}

/** A full date, not a year on its own. A year is not enough to call a company old or new. */
function dayNumber(value: string): number | null {
  const text = value.trim();
  if (!/\d{4}/.test(text) || /^\d{4}$/.test(text)) return null;
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) return null;
  return Math.floor(parsed / 86_400_000);
}

/** True when the first invoice is under 30 days after the company opened, or before it opened. Null when the dates are not full. */
export function shelfFromDates(incorporated: string, firstPaid: string): boolean | null {
  const opened = dayNumber(incorporated);
  const billed = dayNumber(firstPaid);
  if (opened === null || billed === null) return null;
  const days = billed - opened;
  if (days < 0) return true;
  return days < 30;
}

function staffNamedIn(directors: string): string | null {
  if (!box().live) return null;
  const text = directors.toLowerCase();
  for (const name of box().officers) {
    const person = name.trim();
    if (!person.includes(" ") || person.length < 5) continue;
    const needle = person.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^a-z])${needle}([^a-z]|$)`).test(text)) return person;
  }
  return null;
}

export function vendorSignals(v: Vendor, ledger?: Ledger): { band: Band; lines: string[] } {
  const lines: string[] = [];
  let blocked = false;
  let watch = false;
  const kin = kinOf(v.id, ledger);
  if (kin) {
    lines.push(kin);
    blocked = true;
  }
  const twins = listedVendors().filter((o) => o.id !== v.id && o.accountNumber === v.accountNumber);
  if (twins.length) {
    lines.push(`Pays into the same ${v.bank} account as ${twins.map((t) => t.name).join(", ")}.`);
    blocked = true;
  }
  const young = shelfFromDates(box().live ? (v.ng?.opened ?? "") : v.incorporated, v.firstPaid);
  if ((!box().live && v.shelf) || young === true) {
    lines.push(
      box().live && v.ng?.opened
        ? `The register opened this name on ${v.ng.opened}. First invoice ${v.firstPaid}.`
        : `Incorporated ${v.incorporated}. First invoice ${v.firstPaid}.`,
    );
    blocked = true;
  }
  if (v.ng?.state === "inactive" || v.ng?.state === "absent") {
    lines.push(v.ng.note);
    blocked = true;
  }
  if (!namesMatch(v.name, v.accountName)) {
    lines.push(`The bank account is in the name of ${v.accountName}, not the company.`);
    watch = true;
  }
  const staff = staffNamedIn(v.directors);
  if (staff) {
    lines.push(`${staff} is named among the directors.`);
    blocked = true;
  }
  if (!box().live && tinWritten(v.tin) && !v.tinValid) {
    lines.push("On this book the TIN is marked not valid. This program did not call the tax office.");
    watch = true;
  }
  if (!lines.length) lines.push("Nothing on this vendor matches a staff family, a shared account, or a shelf company.");
  return { band: blocked ? "blocked" : watch ? "watch" : "cleared", lines };
}

export function broughtFresh(p: Payment, ledger: Ledger): boolean {
  if (!box().live && !isOfficer(p.requestedBy)) return false;
  const vendor = vendorById(p.vendorId);
  if (vendor.historicalPaid > 0) return false;
  return !listedPayments().some((other) => other.id !== p.id && other.vendorId === vendor.id && ledger.released[other.id]);
}

export function invoiceFlag(p: Payment, payments: Payment[]): Flag | null {
  const key = p.invoice.trim().toLowerCase();
  if (!key) return null;
  const other = payments.find((item) => item.id !== p.id && item.invoice.trim().toLowerCase() === key);
  if (!other) return null;
  return {
    code: "twice",
    severity: "hard",
    title: "This invoice number was already used",
    detail: `${p.invoice} is also on ${other.id}. A new date does not make it a new bill.`,
  };
}

export function flagsFor(p: Payment, ledger: Ledger): Flag[] {
  const v = vendorById(p.vendorId);
  const flags: Flag[] = [];
  const signals = vendorSignals(v, ledger);
  if (signals.band !== "cleared") {
    flags.push({
      code: "vendor",
      severity: "hard",
      title: signals.band === "blocked" ? "Vendor frozen" : "Vendor will not clear",
      detail: signals.lines.join(" "),
    });
  }
  if (broughtFresh(p, ledger)) {
    flags.push({
      code: "first",
      severity: "hard",
      title: "First time this company has been paid",
      detail: `${p.requestedBy}, an officer, brought ${v.name}. It is not on the family list. That is not the same as knowing it. Only the owner can release it.`,
    });
  }
  if (!p.po) {
    flags.push({
      code: "po",
      severity: "hard",
      title: "No purchase order",
      detail: "Nothing was ordered on the company register before this invoice arrived.",
    });
  } else if (p.poAmount != null && Math.abs(p.amount - p.poAmount) / p.poAmount > 0.02) {
    flags.push({
      code: "drift",
      severity: "hard",
      title: "Invoice does not match the order",
      detail: `The order was ${nairaFull(p.poAmount)}. The invoice is ${nairaFull(p.amount)}.`,
    });
  }
  const twice = invoiceFlag(p, listedPayments());
  if (twice) flags.push(twice);
  const line = ledger.line;
  if (p.amount >= line * 0.9 && p.amount < line) {
    flags.push({
      code: "dodge",
      severity: "hard",
      title: "Just under the chairman line",
      detail: `The ceiling is ${nairaFull(line)}. This invoice sits in the top tenth under it.`,
    });
  }
  if (p.splitGroup) {
    const group = listedPayments().filter((o) => o.splitGroup === p.splitGroup && !ledger.rejected[o.id]);
    const sum = group.reduce((s, o) => s + o.amount, 0);
    if (group.length > 1 && sum >= line && group.every((o) => o.amount < line)) {
      flags.push({
        code: "split",
        severity: "hard",
        title: "Split to hide the total",
        detail: `${group.length} invoices total ${nairaFull(sum)}. Each one is under the line. Together they are not.`,
      });
    }
  }
  const proof = ledger.proofs[p.id];
  if (p.needsField) {
    if (!proof) {
      flags.push({
        code: "field",
        severity: "proof",
        title: "No field proof",
        detail: `${p.site} has not confirmed that this arrived.`,
      });
    } else if (!hasRealCount(p, ledger)) {
      flags.push({
        code: "counter",
        severity: "hard",
        title: countFault(p, ledger) ?? "This count does not stand",
        detail: "The count has to be a person on the owner's list. Not an officer, not the person who asked, and not the same junior on every officer bill this month.",
      });
    }
  }
  const ring = ringFlag(p, ledger);
  if (ring) flags.push(ring);
  const jump = provenPrice(p, ledger);
  if (jump) {
    const fromHistory = priceJump(p) === null;
    flags.push({
      code: "price",
      severity: "hard",
      title: `Last price was ${nairaFull(jump.last)}. This is ${nairaFull(jump.now)}`,
      detail: fromHistory
        ? `At least two earlier bills for ${jump.goods} had a quantity. The highest unit price was ${nairaFull(jump.last)}. This unit price is ${nairaFull(jump.now)}, more than double. Bill totals were not compared. Only the owner releases it.`
        : `The last time this company paid for ${jump.goods}, the price was ${nairaFull(jump.last)}. This bill is ${nairaFull(jump.now)}, more than double. The goods can be real. The price is the leak. Only the owner releases it.`,
    });
  }
  const alike = sameGoods(p, ledger);
  const names = new Set(alike.map((item) => item.vendorId));
  const together = alike.reduce((total, item) => total + item.amount, 0);
  if (names.size >= 2 && together >= ledger.line) {
    flags.push({
      code: "goods",
      severity: "hard",
      title: "Same goods, split across names",
      detail: `${names.size} companies billed ${goodsOf(p, ledger)} at ${p.site} ${box().live ? "in seven days" : "this week"}. Together ${nairaFull(together)}. A new invoice number does not reset the line. Only the owner releases them.`,
    });
  }
  const week = weekCeiling(p, ledger);
  if (week.over) {
    flags.push({
      code: "week",
      severity: "hard",
      title: week.kind === "vendor" ? "This vendor's week is over the line" : "This department's week is over the line",
      detail: `${week.name} is ${nairaFull(week.sum)} ${box().live ? "in seven days" : "this week"} across ${week.count} bills. Each bill can sit under the line. The week does not. Only the owner releases this one.`,
    });
  }
  if (box().live) flags.push(...liveFlags(p, ledger));
  return flags;
}

function bankWindow(ledger: Ledger): Payment[] {
  const list = ledger.bankList;
  if (!list) return [];
  return listedPayments().filter((other) => {
    if (ledger.rejected[other.id]) return false;
    const gap = daysBetween(other.date, list.week);
    return gap !== null && gap <= 6;
  });
}

function minutesApart(left: string, right: string): number | null {
  const asTime = (value: string) => Date.parse(value.length === 16 ? `${value}:00Z` : value);
  const a = asTime(left);
  const b = asTime(right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.abs(a - b) / 60000;
}

function sameHands(p: Payment, ledger: Ledger): string {
  const names = (ledger.measured?.[p.id] ?? []).map((item) => item.by).sort();
  return [p.requestedBy, ...names].join("|");
}

/** Both counts match the invoice, and both were typed within three minutes of the bill. */
function writtenTogether(p: Payment, ledger: Ledger): boolean {
  const filed = ledger.billAt?.[p.id];
  const measures = ledger.measured?.[p.id] ?? [];
  if (!filed || !p.qty || measures.length < 2) return false;
  if (measures.some((item) => item.qty !== p.qty)) return false;
  return measures.every((item) => {
    const gap = minutesApart(filed, item.at);
    return gap !== null && gap <= 3;
  });
}

/** The fifteen holes, on a live company only. A missing fact is a hard stop. It is not called a finding. */
export function liveFlags(p: Payment, ledger: Ledger): Flag[] {
  if (!box().live) return [];
  const flags: Flag[] = [];
  const vendor = vendorById(p.vendorId);
  const goods = goodsOf(p, ledger);
  if (!p.qty || p.qty <= 0) {
    flags.push({
      code: "qty",
      severity: "hard",
      title: "No quantity",
      detail: "A bill with no quantity is not priced. Write how many.",
    });
  }
  if (goods === "other") {
    flags.push({
      code: "goods-name",
      severity: "hard",
      title: "These goods have no name on the list",
      detail: "A description that matches nothing is not compared. Use a named good, or the owner adds the word.",
    });
  }
  const quantified = listedPayments()
    .filter((other) => !ledger.rejected[other.id] && goods !== "other" && goodsOf(other, ledger) === goods && other.qty && other.qty > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const index = quantified.findIndex((other) => other.id === p.id);
  if (index >= 0 && index < 2) {
    flags.push({
      code: "baseline",
      severity: "hard",
      title: "This price sets the normal",
      detail: "The first two prices for this thing are the normal. Only the owner releases them, and a note has to name the bill. A high first price does not become the ceiling on its own.",
    });
  }
  if (p.qty && p.qty > 0 && goods !== "other") {
    const series = quantified
      .filter((other) => other.date < p.date || (other.date === p.date && other.id <= p.id))
      .map((other) => other.amount / (other.qty as number));
    const creep = priceCreep(series);
    if (creep) {
      flags.push({
        code: "creep",
        severity: "hard",
        title: "The price has stepped up three times",
        detail: `The unit price went from ${nairaFull(Math.round(creep.from))} to ${nairaFull(Math.round(creep.to))} in three rises. A slow climb is still a climb.`,
      });
    }
  }
  const onStatement = statementCoversBill(p, ledger.bankLines, listedPayments(), listedVendors(), ledger.currency);
  if (!onStatement) {
    const covered = ledger.bankList && daysBetween(p.date, ledger.bankList.week) !== null && (daysBetween(p.date, ledger.bankList.week) as number) <= 6;
    if (!covered) {
      flags.push({
        code: "outside",
        severity: "hard",
        title: "No bank list covers this bill",
        detail: "The owner types how many payments left the bank, and the total. A payment that was never typed here is not watched, so nothing in an unlisted week leaves. A pasted statement covers only the bill it matches. This program still does not pay the bank.",
      });
    } else if (ledger.bankList) {
      const rows = bankWindow(ledger);
      const sum = rows.reduce((total, item) => total + item.amount, 0);
      if (rows.length > ledger.bankList.count || sum > ledger.bankList.total) {
        flags.push({
          code: "outside",
          severity: "hard",
          title: "The book is larger than the bank list",
          detail: "More has been typed here than the owner said left the bank. Find the one that does not belong, or correct the list.",
        });
      }
    }
  }
  const order = orderFlag(p, ledger.orders, vendor.accountNumber);
  if (order) flags.push(order);
  const standing = ledger.pace === true;
  flags.push({
    code: "arrival",
    severity: standing ? "note" : "hard",
    title: standing ? "The truck was not seen" : "Typed numbers are not the goods",
    detail: standing
      ? "Pace is on. Two matching counts are not the goods. Finance may release this under the line when nothing else is red. A second fast match, a different count, a price jump, a family name, or a register that did not answer still waits for the owner."
      : "The invoice, the price, the quantity, and any gate count were typed by people at this company. Marking the bill as not arriving does not change that. Two people agreeing does not show the goods are there. Only the owner can release this, and the note is kept.",
  });
  const signed = ledger.vendorOk?.[vendor.id];
  if (!signed?.family || !signed.papers || !signed.invoice || !signed.account) {
    flags.push({
      code: "signed",
      severity: "hard",
      title: "The owner has not signed this vendor",
      detail: "The owner signs four things: they asked about family, they saw the papers, they know this invoice is from this company, and they know this bank account. An unsigned vendor does not get paid.",
    });
  }
  if (!nigeriaConfirmed(vendor)) {
    const ng = vendor.ng;
    flags.push({
      code: "papers",
      severity: "hard",
      title: "The register has not returned the papers",
      detail:
        ng?.state === "unreachable"
          ? "The public search did not answer. A typed tax number, year, or director was not counted."
          : ng?.state === "absent"
            ? "This exact name is not on the public search. What was typed does not put it there."
            : ng?.state === "inactive"
              ? "The public search returned this name and it is not active."
              : ng?.state === "active"
                ? "The public search returned the name, but not the RC, the tax number, and the opening date. A typed value does not fill the gap."
                : "A typed tax number, year, or director is not a check. The public search has to return them.",
    });
  } else if (vendor.tin.replace(/\D/g, "") && vendor.ng?.tin && vendor.tin.replace(/\D/g, "") !== vendor.ng.tin.replace(/\D/g, "")) {
    flags.push({
      code: "papers",
      severity: "hard",
      title: "The typed tax number is not the register's",
      detail: `The bill says ${vendor.tin}. The register returned ${vendor.ng.tin}. They are not the same.`,
    });
  }
  if (!accountFits(vendor.accountNumber)) {
    flags.push({
      code: "account",
      severity: "hard",
      title: "The account does not fit a payment file",
      detail: "The account must be the bank's number, unchanged. A missing account, or one that had to be shortened, does not get paid.",
    });
  }
  if (box().officers.includes(p.requestedBy) && box().counters.includes(p.requestedBy)) {
    flags.push({
      code: "shared",
      severity: "hard",
      title: "This name sits in two seats",
      detail: `${p.requestedBy} is both an officer and a gate counter. One person cannot hold both. Give the count to someone else.`,
    });
  }
  if (!ledger.relatedSet) {
    flags.push({
      code: "books",
      severity: "hard",
      title: "Other companies are not named",
      detail: "The owner writes the other companies that pay people, or signs that there are none. A bill paid from another book is not watched from here.",
    });
  }
  const own = [box().name, ...(ledger.related ?? [])].find((name) => name && sameLegalName(name, vendor.name));
  if (own) {
    flags.push({
      code: "books",
      severity: "hard",
      title: "This vendor is one of your own companies",
      detail: `${vendor.name} matches ${own}. Paying your own name from this book stays frozen.`,
    });
  }
  const counters = [...new Set(ledger.counts?.[p.id] ?? [])];
  if (p.needsField && counters.length < 2) {
    flags.push({
      code: "two-count",
      severity: "hard",
      title: "One count is not enough",
      detail: "Two different people on the owner's list have to count this. One person can be wrong, or in on it.",
    });
  }
  const plants = ledger.plants ?? [];
  if (plants.length > 0 && !plants.some((plant) => plant.name.toLowerCase() === p.site.trim().toLowerCase())) {
    flags.push({
      code: "plant",
      severity: "hard",
      title: "This bill names no plant",
      detail: "The owner has named the plants and the account each one pays from. This bill's site is not one of them.",
    });
  }
  const ceiling = (ledger.ceilings ?? []).find((item) => item.goods === goods && payCurrency(item.currency) === billMoney(p, ledger.currency));
  if (ceiling && p.qty && p.qty > 0 && goods !== "other" && p.amount / p.qty > ceiling.unitNaira) {
    flags.push({
      code: "market",
      severity: "hard",
      title: "Over the price ceiling",
      detail: `The unit price is ${Math.round(p.amount / p.qty)} ${billMoney(p, ledger.currency)}. The ceiling for ${goods} is ${ceiling.unitNaira} ${payCurrency(ceiling.currency)}. This is the owner's number, not a live market.`,
    });
  }
  const onRegister = vendor.world?.state === "active" || (vendor.ng?.state === "active" && Boolean(vendor.ng.rc));
  if (!onRegister) {
    flags.push({
      code: "registry",
      severity: "hard",
      title: "No register has returned this name",
      detail:
        vendor.ng?.state === "unreachable"
          ? "The public search did not answer. A typed CAC number was not counted."
          : vendor.ng?.state === "absent"
            ? "This exact name is not on the public search. What was typed does not put it there."
            : vendor.ng?.state === "inactive"
              ? "The public search returned this name and it is not active."
              : "A typed CAC number is not a check. The public search has to return this exact name as active.",
    });
  }
  if (p.needsField) {
    const measures = ledger.measured?.[p.id] ?? [];
    const counted = [...new Set(ledger.counts?.[p.id] ?? [])];
    for (const name of counted) {
      if (!measures.some((item) => item.by === name)) {
        flags.push({
          code: "story",
          severity: "hard",
          title: "The count has no number",
          detail: `${name} confirmed the bill without typing how many arrived. A tap is not a count, and the number cannot be added later.`,
        });
      }
    }
    const wrong = measures.find((item) => p.qty && item.qty !== p.qty);
    if (wrong && p.qty) {
      flags.push({
        code: "story",
        severity: "hard",
        title: "The gate counted a different number",
        detail: `${wrong.by} counted ${wrong.qty}. The invoice says ${p.qty}. The invoice number was not on the counter's screen, and the number cannot be changed.`,
      });
    }
    const told = writtenTogether(p, ledger);
    if (told) {
      const again = listedPayments().some((other) => other.id !== p.id && writtenTogether(other, ledger) && sameHands(other, ledger) === sameHands(p, ledger));
      if (again) {
        flags.push({
          code: "story",
          severity: "hard",
          title: "The invoice and the count were typed together",
          detail: `${sameHands(p, ledger).split("|").join(", ")} have done this before. Both counts match the invoice, and both were typed within three minutes of the bill. The first time can be a truck at the gate. The second time is a story.`,
        });
      }
    }
  }
  if (p.needsField) {
    const ticket = ledger.tickets?.[p.id];
    const reused = ticket ? Object.entries(ledger.tickets ?? {}).some(([id, item]) => id !== p.id && item.id === ticket.id) : false;
    if (!ticket || ticket.by === p.requestedBy || reused) {
      flags.push({
        code: "yard",
        severity: standing ? "note" : "hard",
        title: standing ? "No gate ticket, and pace is on" : "No gate ticket",
        detail: standing
          ? "There is no weighbridge or gate ticket from someone else. Pace lets finance release this under the line. This book did not see the goods."
          : reused
            ? "This gate ticket is already on another bill."
            : "Two people can count and still agree on goods that are not there. File the weighbridge or gate ticket. The counter types a number this screen does not show them.",
      });
    }
  }
  if (ledger.watch) {
    const newest = (ledger.bankLines ?? []).reduce((max, line) => (line.date > max ? line.date : max), "");
    if (!newest || p.date > newest) {
      flags.push({
        code: "dark",
        severity: "hard",
        title: "The account is dark",
        detail: newest
          ? `The statement only runs to ${newest}. This bill is later. What leaves after that date is not on this screen.`
          : "Account watch is on and no statement is in. A debit that leaves today is not on this screen.",
      });
    }
  }
  return flags;
}

function ringFlag(p: Payment, ledger: Ledger): Flag | null {
  if (!isOfficer(p.requestedBy)) return null;
  const proof = ledger.proofs[p.id];
  const names = [p.requestedBy];
  if (proof && isOfficer(proof.by) && proof.by !== p.requestedBy) names.push(proof.by);
  if (names.length >= 2) {
    return {
      code: "ring",
      severity: "hard",
      title: "Officers signed this together",
      detail: `${names.join(" and ")} are both on this bill. The rest of the officers can sign it too. That is still one hand. Only the owner releases it.`,
    };
  }
  const signedBothWays = listedPayments().some(
    (other) =>
      other.id !== p.id &&
      isOfficer(other.requestedBy) &&
      other.requestedBy !== p.requestedBy &&
      ledger.proofs[other.id]?.by === p.requestedBy,
  );
  if (signedBothWays) {
    return {
      code: "ring",
      severity: "hard",
      title: "This officer is signing both ways",
      detail: `${p.requestedBy} has a bill in the queue and has also confirmed another officer’s bill. The ring is closing. Only the owner can release it.`,
    };
  }
  return null;
}

export type Status = "released" | "rejected" | "hard" | "needs-proof" | "needs-owner" | "needs-chairman" | "ready";

export function statusOf(p: Payment, ledger: Ledger): Status {
  if (ledger.released[p.id]) return "released";
  if (ledger.rejected[p.id]) return "rejected";
  const flags = flagsFor(p, ledger);
  if (flags.some((f) => f.severity === "hard")) return "hard";
  if (flags.some((f) => f.severity === "proof")) return "needs-proof";
  if (isOfficer(p.requestedBy)) return "needs-owner";
  if (p.amount >= ledger.line) return "needs-chairman";
  return "ready";
}

export function hasRealCount(p: Payment, ledger: Ledger): boolean {
  if (!p.needsField) return true;
  return countFault(p, ledger) === null;
}

export function countFault(p: Payment, ledger: Ledger): string | null {
  if (!p.needsField) return null;
  const proof = ledger.proofs[p.id];
  if (!proof) return "Nobody on the owner's list has counted this.";
  if (proof.by === p.requestedBy) return `${proof.by} asked for this bill. They cannot count it.`;
  if (isOfficer(proof.by) || !isCounter(proof.by)) {
    return `${proof.by} is not on the owner's list. A typed name is not a count.`;
  }
  if (isOfficer(p.requestedBy) && officerCountIndex(p, ledger) >= 2) {
    return `${proof.by} has already counted two officer bills this month. This one needs someone else.`;
  }
  if (box().live) {
    const names = [...new Set(ledger.counts?.[p.id] ?? [])];
    if (names.length < 2) return "One count is not enough. A second person on the owner's list has to count it too.";
  }
  return null;
}

function officerCountIndex(p: Payment, ledger: Ledger): number {
  const proof = ledger.proofs[p.id];
  if (!proof) return 0;
  const month = proof.at.slice(0, 7);
  const group = listedPayments().filter((other) => {
    if (!isOfficer(other.requestedBy)) return false;
    const otherProof = ledger.proofs[other.id];
    if (!otherProof || otherProof.by !== proof.by) return false;
    return otherProof.at.slice(0, 7) === month;
  }).sort((a, b) => {
    const left = ledger.proofs[a.id].at;
    const right = ledger.proofs[b.id].at;
    return left.localeCompare(right) || a.id.localeCompare(b.id);
  });
  return group.findIndex((item) => item.id === p.id);
}

function exitsKept(before: Exit[] | undefined, after: Exit[] | undefined): boolean {
  for (const exit of before ?? []) {
    const next = (after ?? []).find((item) => item.id === exit.id);
    if (!next) return false;
    if (next.way !== exit.way || next.holder !== exit.holder || next.account !== exit.account || next.amount !== exit.amount || next.day !== exit.day || next.currency !== exit.currency) return false;
    if ((next.opened ?? "") !== (exit.opened ?? "")) return false;
    if (exit.closed && next.closed !== exit.closed) return false;
  }
  return true;
}

/** What still has to happen before more money is allowed to leave. Empty when watch is off. */
export function watchGap(ledger: Ledger, today: string): string | null {
  if (!ledger.watch) return null;
  const day = today.slice(0, 10);
  if (!ledger.exitsSet) {
    return "Name every other way money can leave, or sign that the payment file is the only way. A bank app, a branch, or a standing order is invisible until you do. Nothing else leaves until then.";
  }
  const newest = (ledger.bankLines ?? []).reduce((max, line) => (line.date > max ? line.date : max), "");
  const seen = (ledger.seenOn ?? "") >= day || newest >= day;
  if (!seen) {
    return "The account has not been seen today. Paste the statement, even if you are pasting it again. Nothing else leaves until you do. This book does not see the bank.";
  }
  const outside = outsideLines(ledger.bankLines, listedPayments(), listedVendors(), ledger, ledger.exits, ledger.passes);
  if (outside.some((line) => !ledger.answers?.[line.id])) {
    return "A debit left by a way this book did not write. File what the bank said. Nothing else leaves until that line is answered.";
  }
  return null;
}

export function releaseBlock(p: Payment, ledger: Ledger): string | null {
  if (ledger.released[p.id] || ledger.rejected[p.id]) return "Already decided.";
  if (ledger.frozen) return "The payment freeze is on. Lift it before this bill is released.";
  const gap = watchGap(ledger, todayStamp());
  if (gap) return gap;
  const role = ledger.role;
  if (role === "procurement") return "Procurement cannot release money. A different seat holds the second key.";
  if (role === "site" || role === "witness" || role === "counter") return "This seat does not release money.";
  if (p.requestedBy === "Amaka Briggs" && role === "finance") return "You requested this. Someone else must release it.";
  if (!hasRealCount(p, ledger)) {
    return "Nobody outside the bosses has counted this. Pay does not invent a count.";
  }
  if (isOfficer(p.requestedBy) && role !== "chairman") {
    return `${p.requestedBy} is an officer. The other officers can all sign beside them. That is still one hand. Only the owner releases this.`;
  }
  const flags = flagsFor(p, ledger);
  const hard = flags.some((f) => f.severity === "hard");
  if (hard && role !== "chairman") return "Hard stop. Only the chairman can override, and the override is kept.";
  if (hard && role === "chairman") {
    if (box().live && !ledger.witness?.[p.id]) return "A red bill needs a note that names this bill before the owner can release it. The note is the second pair of eyes.";
    return null;
  }
  if (p.amount >= ledger.line && role !== "chairman") return `Over ${nairaFull(ledger.line)}. This needs the chairman’s key.`;
  return null;
}

export function confirmBlock(p: Payment, ledger: Ledger): string | null {
  if (!p.needsField) return "This payment does not need a gate count.";
  if (ledger.released[p.id] || ledger.rejected[p.id]) return "Already decided.";
  const proof = ledger.proofs[p.id];
  if (proof && hasRealCount(p, ledger)) return "Already counted by someone on the owner's list.";
  if (ledger.role !== "counter" && ledger.role !== "chairman") {
    return "Only a gate counter files a count, under their own name. Only the owner can replace a count that does not stand.";
  }
  if (ledger.role === "counter" && proof && !(box().live && (ledger.counts?.[p.id]?.length ?? 1) < 2)) {
    return "This count does not stand. Only the owner can replace it.";
  }
  return null;
}

export type LinkState = "done" | "broken" | "paper" | "waiting";

export type ChainLink = { id: string; label: string; state: LinkState; detail: string };

export function chainFor(p: Payment, ledger: Ledger): ChainLink[] {
  const vendor = vendorById(p.vendorId);
  const signals = vendorSignals(vendor, ledger);
  const proof = ledger.proofs[p.id];
  const stood = Boolean(proof) && hasRealCount(p, ledger);
  const paperGate = Boolean(proof) && !stood;
  const fresh = broughtFresh(p, ledger);
  const orderBroken = !p.po || (p.poAmount != null && Math.abs(p.amount - p.poAmount) / p.poAmount > 0.02);
  return [
    {
      id: "raise",
      label: "Raised",
      state: "done",
      detail: `${p.requestedBy}${isOfficer(p.requestedBy) ? ", an officer," : ""} asked for this.`,
    },
    {
      id: "order",
      label: "Ordered",
      state: orderBroken ? "broken" : "done",
      detail: !p.po
        ? "No purchase order. The paper invoice arrived with nothing behind it."
        : orderBroken
          ? `The order was ${nairaFull(p.poAmount ?? 0)}. The invoice is ${nairaFull(p.amount)}.`
          : `${p.po} matches the invoice.`,
    },
    {
      id: "gate",
      label: "Counted at the gate",
      state: stood ? "done" : paperGate ? "paper" : "broken",
      detail: stood
        ? `${proof?.by} counted it at ${p.site}. That person is on the owner's list.`
        : paperGate
          ? `${proof?.by} is on the paper. That is not a count.`
          : `Nothing at ${p.site} has been counted by someone on the owner's list.`,
    },
    {
      id: "vendor",
      label: "A real company",
      state: fresh ? "paper" : signals.band === "cleared" ? "done" : "broken",
      detail: fresh ? `First time ${vendor.name} has been paid. ${p.requestedBy} brought it.` : (signals.lines[0] ?? ""),
    },
    {
      id: "officers",
      label: "Officer signatures",
      state: isOfficer(p.requestedBy) ? "paper" : "done",
      detail: isOfficer(p.requestedBy)
        ? "The officers can all sign. Those signatures are one hand. They do not close the chain."
        : "A junior raised this. No officer’s signature is standing in for the payment.",
    },
    {
      id: "owner",
      label: "Owner",
      state: ledger.released[p.id] ? "done" : ledger.rejected[p.id] ? "broken" : "waiting",
      detail: ledger.released[p.id]
        ? "The owner released it. The chain closed here, not on paper."
        : ledger.rejected[p.id]
          ? "Refused. The money stays."
          : isOfficer(p.requestedBy)
            ? "The chain stops here until the owner sees it."
            : "Finance can close a junior bill only after the gate is a real count.",
    },
  ];
}

export function totals(ledger: Ledger) {
  let held = 0;
  let released = 0;
  let rejected = 0;
  let hard = 0;
  let ready = 0;
  for (const p of listedPayments()) {
    const s = statusOf(p, ledger);
    if (s === "released") released += p.amount;
    else if (s === "rejected") rejected += p.amount;
    else held += p.amount;
    if (s === "hard") hard += 1;
    if (s === "ready") ready += p.amount;
  }
  return { held, released, rejected, hard, ready };
}

export function maskAccount(n: string, role: Role): string {
  if (role === "chairman" || role === "finance") return n;
  return `•••• ${n.slice(-4)}`;
}

export type SupplierCheck = { name: string; passed: boolean; state: "pass" | "fail" | "open"; detail: string };

/** The same facts as the vendor band, one check at a time. An open check was not looked up. It is not a failure. */
export function supplierChecks(v: Vendor, ledger?: Ledger): { band: Band; checks: SupplierCheck[] } {
  const kin = kinOf(v.id, ledger);
  const twins = listedVendors().filter((o) => o.id !== v.id && o.accountNumber === v.accountNumber);
  const named = namesMatch(v.name, v.accountName);
  const young = shelfFromDates(box().live ? (v.ng?.opened ?? "") : v.incorporated, v.firstPaid);
  const shelf = box().live ? young === true : v.shelf || young === true;
  const tinDigits = v.tin.replace(/\D/g, "");
  const registerTin = v.ng?.tin?.replace(/\D/g, "") ?? "";
  const tinFromRegister = registerTin.length >= 6 && tinDigits.length >= 6 && registerTin === tinDigits;
  const tinDisagrees = registerTin.length >= 6 && tinDigits.length >= 6 && registerTin !== tinDigits;
  const staff = staffNamedIn(v.directors);
  const checks: SupplierCheck[] = [
    {
      name: "Not tied to staff",
      passed: !kin && !staff && !box().live,
      state: kin || staff ? "fail" : box().live ? "open" : "pass",
      detail: kin || (staff ? `${staff} is named among the directors.` : box().live ? "The directors were typed, or left blank. Neither is a clear. The public search does not return directors." : "No director on this company matches a staff family."),
    },
    {
      name: "Its own bank account",
      passed: twins.length === 0,
      state: twins.length === 0 ? "pass" : "fail",
      detail: twins.length ? `Same ${v.bank} account as ${twins.map((t) => t.name).join(", ")}.` : "No other vendor is paid into this account.",
    },
    {
      name: "Not a shelf company",
      passed: young === false && !v.shelf,
      state: shelf ? "fail" : young === false ? "pass" : "open",
      detail: shelf
        ? box().live && v.ng?.opened
          ? `The register opened this name on ${v.ng.opened}. First invoice ${v.firstPaid}. A company billed within 30 days of opening does not pass.`
          : `Incorporated ${v.incorporated}. First invoice ${v.firstPaid}. A company billed within 30 days of opening does not pass.`
        : young === false
          ? "The first invoice is well after the company opened."
          : box().live
            ? "The public search did not return an opening date. A year typed on the bill is not a check."
            : "A full opening date and a full first-invoice date are not both on file, so this is not called old.",
    },
    {
      name: "Corporate Affairs Commission",
      passed: v.ng?.state === "active",
      state: !v.ng || v.ng.state === "unreachable" ? "open" : v.ng.state === "active" ? "pass" : "fail",
      detail: v.ng?.note ?? "Not looked up on the public register yet. A tick is not a search.",
    },
    {
      name: "The account is the company",
      passed: named,
      state: named ? "pass" : "fail",
      detail: named ? "The bank account name matches the company." : `The bank account is in the name of ${v.accountName}, not the company.`,
    },
    {
      name: "TIN on the book",
      passed: tinFromRegister,
      state: tinFromRegister ? "pass" : tinDisagrees ? "fail" : "open",
      detail: tinFromRegister
        ? `The tax number matches the one the register returned (${v.ng?.tin}).`
        : tinDisagrees
          ? `The bill says ${v.tin}. The register returned ${v.ng?.tin}. They are not the same.`
          : "No tax number has come back from the register. A number typed on the bill is not a check.",
    },
    {
      name: "Global legal-entity register",
      passed: v.world?.state === "active",
      state: v.world?.state === "active" ? "pass" : "open",
      detail: registerNote(v.world),
    },
  ];
  return { band: vendorSignals(v, ledger).band, checks };
}

export function bandLabel(band: Band): string {
  if (band === "blocked") return "Frozen";
  if (band === "watch") return "Will not clear";
  return "Clear";
}

export function statusLabel(s: Status): string {
  if (s === "released") return "Released";
  if (s === "rejected") return "Refused";
  if (s === "hard") return "Hard stop";
  if (s === "needs-proof") return "Needs proof";
  if (s === "needs-owner") return "Needs the owner";
  if (s === "needs-chairman") return "Needs chairman";
  return "Ready for second key";
}

export function ownerOnly(role: Role): string | null {
  if (role === "chairman") return null;
  return "Officers do not move the line, the family list, or a red mark.";
}

export function redactNotes(ledger: Ledger, role: Role): Ledger {
  if (role === "chairman") return ledger;
  return { ...ledger, reports: ledger.reports.map((report) => ({ ...report, body: "" })) };
}

export function keepStoredNotes(prev: Ledger, next: Ledger, role: Role): Ledger {
  if (role === "chairman") return next;
  const stored = new Map(prev.reports.map((report) => [report.id, report]));
  return {
    ...next,
    reports: next.reports.map((report) => stored.get(report.id) ?? report),
  };
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function keptKeys(before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined): boolean {
  if (!before) return true;
  for (const key of Object.keys(before)) {
    if (!after || JSON.stringify(after[key]) !== JSON.stringify(before[key])) return false;
  }
  return true;
}

function linesKept(before: { id: string }[] | undefined, after: { id: string }[] | undefined): boolean {
  if (!before?.length) return true;
  for (const line of before) {
    const found = (after ?? []).find((item) => item.id === line.id);
    if (!found || JSON.stringify(found) !== JSON.stringify(line)) return false;
  }
  return true;
}

function plantsKept(before: Plant[] | undefined, after: Plant[] | undefined): boolean {
  for (const plant of before ?? []) {
    const next = (after ?? []).find((item) => item.id === plant.id);
    if (!next || next.name !== plant.name || next.account !== plant.account) return false;
    if (plant.bic && next.bic !== plant.bic) return false;
  }
  return true;
}

function ceilingsKept(before: Ceiling[] | undefined, after: Ceiling[] | undefined): boolean {
  for (const item of before ?? []) {
    const next = (after ?? []).find((ceiling) => ceiling.goods === item.goods && payCurrency(ceiling.currency) === payCurrency(item.currency));
    if (!next || next.unitNaira > item.unitNaira) return false;
  }
  return true;
}

export function seatChange(prev: Ledger, next: Ledger, role: Role): string | null {
  if (next.role !== role) return "That seat is not yours.";
  if (role === "counter") {
    const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
    if (
      next.line !== prev.line ||
      next.industry !== prev.industry ||
      next.rollout !== prev.rollout ||
      !same(next.kin, prev.kin) ||
      !same(next.released, prev.released) ||
      !same(next.rejected, prev.rejected) ||
      !same(next.reports, prev.reports)
    ) {
      return "A gate counter files counts and nothing else.";
    }
  }
  if (role !== "chairman") {
    if (next.line !== prev.line || next.industry !== prev.industry || next.rollout !== prev.rollout) return ownerOnly(role);
    if (JSON.stringify(next.kin) !== JSON.stringify(prev.kin)) return ownerOnly(role);
    if (Boolean(next.frozen) !== Boolean(prev.frozen)) return ownerOnly(role);
    if (Boolean(next.watch) !== Boolean(prev.watch)) return ownerOnly(role);
    if (Boolean(next.exitsSet) !== Boolean(prev.exitsSet)) return ownerOnly(role);
    if (!sameJson(next.exits, prev.exits) || !sameJson(next.answers, prev.answers)) return ownerOnly(role);
    if (!sameJson(next.plants, prev.plants) || !sameJson(next.ceilings, prev.ceilings) || !sameJson(next.registry, prev.registry)) return ownerOnly(role);
    if ((next.currency ?? "NGN") !== (prev.currency ?? "NGN") || !sameJson(next.issued, prev.issued)) return ownerOnly(role);
    if (Boolean(next.deputySeal) !== Boolean(prev.deputySeal)) return ownerOnly(role);
    if (Boolean(next.pace) !== Boolean(prev.pace)) return ownerOnly(role);
    if (!sameJson(next.bankList, prev.bankList) || !sameJson(next.vendorOk, prev.vendorOk)) return ownerOnly(role);
    if (!sameJson(next.related, prev.related) || Boolean(next.relatedSet) !== Boolean(prev.relatedSet)) return ownerOnly(role);
    if (!sameJson(next.goods, prev.goods) || !sameJson(next.witness, prev.witness)) return ownerOnly(role);
  }
  if (role !== "chairman" && role !== "finance" && (!sameJson(next.paid, prev.paid) || !sameJson(next.bankLines, prev.bankLines) || !sameJson(next.orders, prev.orders) || !sameJson(next.passes, prev.passes))) {
    return "Only finance or the owner can file a bank reference, bring in a statement, or write a pass.";
  }
  if (!sameJson(next.counts, prev.counts) && role !== "counter") return "Only a gate counter adds a count.";
  if (!sameJson(next.tickets, prev.tickets) && role !== "counter") return "Only a gate counter files a gate ticket.";
  if (!keptKeys(prev.counts, next.counts) || !keptKeys(prev.witness, next.witness) || !keptKeys(prev.paid, next.paid) || !keptKeys(prev.tickets, next.tickets) || !keptKeys(prev.registry, next.registry)) {
    return "A count, a note, a bank reference, a gate ticket, or a register check already filed cannot be wiped.";
  }
  if (!linesKept(prev.bankLines, next.bankLines) || !linesKept(prev.orders, next.orders) || !linesKept(prev.passes, next.passes) || !plantsKept(prev.plants, next.plants)) {
    return "A bank line, an order, a pass, or a plant already brought in cannot be wiped.";
  }
  if (!exitsKept(prev.exits, next.exits)) return "A way out already written cannot be changed, except to close it.";
  if (prev.exitsSet && !next.exitsSet) return "The list of ways out cannot be unsigned.";
  if (!keptKeys(prev.answers, next.answers)) return "What the bank said cannot be wiped.";
  if (prev.seenOn && next.seenOn && next.seenOn < prev.seenOn) return "The day the account was seen cannot be moved back.";
  if (prev.issued && !next.issued) return "A sealed file cannot be wiped.";
  if (prev.issued && next.issued && next.issued.currency !== prev.issued.currency) return "The currency of a sealed file cannot change.";
  if (!ceilingsKept(prev.ceilings, next.ceilings)) return "A price ceiling cannot be raised or removed.";
  const kept = (label: string, before: Record<string, unknown>, after: Record<string, unknown>) => {
    for (const id of Object.keys(before)) {
      if (!after[id] || JSON.stringify(before[id]) !== JSON.stringify(after[id])) return `${label} already made cannot be wiped.`;
    }
    return null;
  };
  const frozen = kept("A decision", prev.released, next.released) || kept("A refusal", prev.rejected, next.rejected);
  if (frozen) return frozen;
  for (const id of Object.keys(prev.proofs)) {
    if (!next.proofs[id] || JSON.stringify(prev.proofs[id]) !== JSON.stringify(next.proofs[id])) {
      const block = confirmBlock(paymentById(id), { ...prev, role });
      if (block) return block;
    }
  }
  for (const id of Object.keys(next.released)) {
    if (!prev.released[id]) {
      const block = releaseBlock(paymentById(id), { ...prev, role });
      if (block) return block;
    }
  }
  for (const id of Object.keys(next.proofs)) {
    if (!prev.proofs[id]) {
      const block = confirmBlock(paymentById(id), { ...prev, role });
      if (block) return block;
    }
  }
  for (const id of Object.keys(next.rejected)) {
    if (!prev.rejected[id] && role !== "chairman" && role !== "finance") return "Only finance or the owner can refuse a payment.";
  }
  for (const report of prev.reports) {
    if (!next.reports.some((item) => item.id === report.id && item.body === report.body)) return "A note already filed cannot be wiped.";
  }
  return null;
}

const MAX_REASON = 300;
const MAX_NOTE = 2000;
const MAX_KIN = 500;

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function applyOwnerGates(
  out: Ledger,
  sent: Ledger,
  today: string,
  note: (kind: string, who: string, text: string, tone: Audit["tone"]) => void,
): { ok: Ledger } | { error: string } {
  let next = out;
  if (sent.bankList && !sameJson(sent.bankList, out.bankList)) {
    const count = Number(sent.bankList.count);
    const total = Number(sent.bankList.total);
    const week = cleanText(sent.bankList.week, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || !Number.isInteger(count) || count < 0 || count > 100000 || !Number.isInteger(total) || total < 0 || total > 1_000_000_000_000) {
      return { error: "Write the bank list as a date, a count, and a total." };
    }
    next = { ...next, bankList: { week, count, total } };
    note("bank", "Chairman", `Bank list for ${week}: ${count} payments, ${nairaFull(total)}. This program does not see the bank.`, "ok");
  }
  if (sent.vendorOk) {
    const vendorOk = { ...(next.vendorOk ?? {}) };
    let changed = false;
    for (const id of Object.keys(sent.vendorOk)) {
      if (!listedVendors().some((vendor) => vendor.id === id)) return { error: "That vendor is not on this company." };
      const incoming = sent.vendorOk[id];
      const prev = vendorOk[id] ?? { family: false, papers: false, invoice: false, account: false };
      const merged: VendorOk = {
        family: prev.family || incoming?.family === true,
        papers: prev.papers || incoming?.papers === true,
        invoice: prev.invoice || incoming?.invoice === true,
        account: prev.account || incoming?.account === true,
      };
      if (!sameJson(merged, prev)) {
        vendorOk[id] = merged;
        changed = true;
        note("sign", "Chairman", `Owner signed ${vendorById(id).name}.`, "ok");
      }
    }
    if (changed) next = { ...next, vendorOk };
  }
  const incomingRelated = Array.isArray(sent.related) ? sent.related : [];
  const related = [...new Set([...(next.related ?? []), ...incomingRelated.map((item) => cleanText(item, 80)).filter((item) => item.length >= 2)])].slice(0, 40);
  const relatedSet = Boolean(next.relatedSet) || sent.relatedSet === true;
  if (relatedSet !== Boolean(next.relatedSet) || related.length !== (next.related ?? []).length) {
    next = { ...next, related, relatedSet };
    note("books", "Chairman", `Other companies named: ${related.length === 0 ? "none." : related.join(", ")}`, "ok");
  }
  const incomingGoods = Array.isArray(sent.goods) ? sent.goods : [];
  const goods = [...new Set([...(next.goods ?? []), ...incomingGoods.map((item) => cleanText(item, 24).toLowerCase()).filter((item) => /^[a-z]{3,24}$/.test(item))])].slice(0, 40);
  if (goods.length !== (next.goods ?? []).length) {
    next = { ...next, goods };
    note("goods", "Chairman", `Named goods: ${goods.join(", ")}.`, "ok");
  }
  if (sent.plants && !sameJson(sent.plants, next.plants)) {
    const plants = [...(next.plants ?? [])];
    for (const item of sent.plants) {
      const name = cleanText(item?.name, 60);
      const account = String(item?.account ?? "").replace(/\s+/g, "").toUpperCase();
      const bic = cleanText(item?.bic, 11).toUpperCase().replace(/\s+/g, "");
      const accountOk = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(account) || /^\d{8,34}$/.test(account);
      if (name.length < 2 || !accountOk) return { error: "Name the plant and the account the money leaves from. An account that does not fit is not shortened." };
      if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) return { error: "The bank code is 8 or 11 characters. It was not guessed." };
      const id = `plt-${account}`;
      const existing = plants.findIndex((plant) => plant.id === id);
      if (existing >= 0) {
        const prior = plants[existing];
        if (bic && !prior.bic) {
          plants[existing] = { ...prior, bic };
          note("plant", "Chairman", `${prior.name} bank code ${bic}. It was typed, not looked up.`, "ok");
        } else if (bic && prior.bic && bic !== prior.bic) return { error: "That plant's bank code is already set." };
        continue;
      }
      if (plants.length >= 40) return { error: "This book holds at most 40 plants." };
      plants.push({ id, name, account, ...(bic ? { bic } : {}) });
      note("plant", "Chairman", `${name} pays from ${account}${bic ? `, bank code ${bic}` : ""}. A bill has to name this plant.`, "ok");
    }
    next = { ...next, plants };
  }
  if (sent.ceilings && !sameJson(sent.ceilings, next.ceilings)) {
    const ceilings = [...(next.ceilings ?? [])];
    for (const item of sent.ceilings) {
      const goodsName = cleanText(item?.goods, 24).toLowerCase();
      const unitNaira = Number(item?.unitNaira);
      const currency = payCurrency(item?.currency);
      if (!/^[a-z]{3,24}$/.test(goodsName) || !Number.isInteger(unitNaira) || unitNaira < 1 || unitNaira > 1_000_000_000) {
        return { error: "A price ceiling is a goods word and a whole unit price." };
      }
      const prior = ceilings.find((ceiling) => ceiling.goods === goodsName && payCurrency(ceiling.currency) === currency);
      if (prior && unitNaira > prior.unitNaira) return { error: "A price ceiling cannot be raised." };
      if (prior && unitNaira === prior.unitNaira) continue;
      const rest = ceilings.filter((ceiling) => !(ceiling.goods === goodsName && payCurrency(ceiling.currency) === currency));
      ceilings.length = 0;
      ceilings.push(...rest, { goods: goodsName, unitNaira, currency });
      note("ceiling", "Chairman", `Ceiling for ${goodsName} is ${unitNaira} ${currency} a unit. This is the owner's number, not the market.`, "ok");
    }
    next = { ...next, ceilings };
  }
  if (sent.registry && !sameJson(sent.registry, next.registry)) {
    for (const id of Object.keys(sent.registry)) {
      if (next.registry?.[id]) continue;
      return { error: "A typed CAC number is not a check and was not saved." };
    }
  }
  return { ok: next };
}

function applyPaid(
  out: Ledger,
  sent: Ledger,
  role: Role,
  who: string,
  note: (kind: string, who: string, text: string, tone: Audit["tone"]) => void,
): { ok: Ledger } | { error: string } {
  let next = out;
  for (const id of Object.keys(sent.paid ?? {})) {
    if (next.paid?.[id]) continue;
    if (!next.released[id]) return { error: "File the bank reference after the bill is released." };
    const ref = cleanText(sent.paid?.[id], 40);
    if (ref.length < 4) return { error: "Write the bank reference. Four characters at least." };
    const payment = paymentById(id);
    if (who.trim() && payment.requestedBy === who.trim()) return { error: "The person who asked for this cannot file the bank reference." };
    if (role !== "chairman" && role !== "finance") return { error: "Only finance or the owner can file a bank reference." };
    const fit = referenceFits(ref, id, next.bankLines, listedPayments(), listedVendors());
    if (fit === "no") return { error: "That reference is not on the statement line for this bill. A typed reference does not clear it." };
    next = { ...next, paid: { ...next.paid, [id]: ref } };
    note("paid", roleById(role).label, `Bank reference ${ref} filed on ${id}. This program did not send it.`, "ok");
  }
  return { ok: next };
}

function applyBrought(
  out: Ledger,
  sent: Ledger,
  role: Role,
  note: (kind: string, who: string, text: string, tone: Audit["tone"]) => void,
): { ok: Ledger } | { error: string } {
  let next = out;
  if (sent.bankLines && !sameJson(sent.bankLines, out.bankLines)) {
    if (role !== "chairman" && role !== "finance") return { error: "Only finance or the owner can bring in a statement." };
    const prevLines = out.bankLines ?? [];
    const added = sent.bankLines.filter((line) => !prevLines.some((item) => item.id === line.id));
    if (prevLines.length + added.length > 5000) return { error: "This book holds at most 5,000 bank lines." };
    next = { ...next, bankLines: [...prevLines, ...added] };
    if (added.length > 0) {
      note("bank", roleById(role).label, `Statement brought in: ${added.length} new line${added.length === 1 ? "" : "s"}. This is the file that was pasted, not a live bank connection.`, "ok");
    }
  }
  if (sent.orders && !sameJson(sent.orders, out.orders)) {
    if (role !== "chairman" && role !== "finance") return { error: "Only finance or the owner can bring in an order list." };
    const prevOrders = out.orders ?? [];
    const added = sent.orders.filter((line) => !prevOrders.some((item) => item.id === line.id));
    if (prevOrders.length + added.length > 5000) return { error: "This book holds at most 5,000 orders." };
    next = { ...next, orders: [...prevOrders, ...added] };
    if (added.length > 0) {
      note("order", roleById(role).label, `Order list brought in: ${added.length} new order${added.length === 1 ? "" : "s"}. A live bill has to match one of them exactly.`, "ok");
    }
  }
  return { ok: next };
}

function tiePaid(out: Ledger, who: string, note: (kind: string, who: string, text: string, tone: Audit["tone"]) => void): Ledger {
  const lines = out.bankLines;
  if (!lines?.length) return out;
  const picture = reflect(lines, listedPayments(), listedVendors(), out);
  let paid = { ...(out.paid ?? {}) };
  let changed = false;
  for (const match of picture.matches) {
    if (!out.released[match.billId] || out.rejected[match.billId] || paid[match.billId]) continue;
    const payment = paymentById(match.billId);
    if (who.trim() && payment.requestedBy === who.trim()) continue;
    const line = lines.find((item) => item.id === match.lineId);
    if (!line) continue;
    const ref = (line.reference.trim().length >= 4 ? line.reference.trim() : line.id).slice(0, 40);
    paid = { ...paid, [match.billId]: ref };
    changed = true;
    note("paid", "Statement", `Bank reference ${ref} filed on ${match.billId} because that statement line matches it. This program did not send it.`, "ok");
  }
  return changed ? { ...out, paid } : out;
}

function fileInstructions(ledger: Ledger, currency: PayCurrency): PayInstruction[] {
  return listedPayments()
    .filter((payment) => ledger.released[payment.id] && !ledger.rejected[payment.id] && !ledger.paid?.[payment.id] && billMoney(payment, ledger.currency) === currency)
    .map((payment) => {
      const vendor = vendorById(payment.vendorId);
      const plant = (ledger.plants ?? []).find((item) => item.name.toLowerCase() === payment.site.trim().toLowerCase());
      return {
        id: payment.id,
        debtorAccount: plant?.account ?? "",
        debtorName: plant?.name || box().name || "Company",
        debtorBic: plant?.bic,
        creditorAccount: vendor.accountNumber,
        creditorName: vendor.accountName,
        amount: payment.amount,
        purpose: payment.purpose,
      };
    });
}

function applyWays(
  out: Ledger,
  sent: Ledger,
  role: Role,
  who: string,
  today: string,
  wantLook: boolean,
  note: (kind: string, who: string, text: string, tone: Audit["tone"]) => void,
): { ok: Ledger } | { error: string } {
  const day = today.slice(0, 10);
  let next = out;
  if (wantLook) {
    if (role !== "chairman" && role !== "finance") return { error: "Only finance or the owner can bring in a statement." };
    next = { ...next, seenOn: day };
    note("seen", roleById(role).label, `The account was seen on ${day}. This is a paste, not a live connection. A debit after this paste is not on the screen until the next one.`, "ok");
  }
  if (sent.exits && !sameJson(sent.exits, out.exits)) {
    if (role !== "chairman") return { error: "Only the owner names a way out." };
    let exits = [...(next.exits ?? [])];
    for (const item of sent.exits) {
      const prior = item.id ? exits.find((exit) => exit.id === item.id) : undefined;
      if (prior) {
        if (item.closed && !prior.closed) {
          exits = exits.map((exit) => (exit.id === prior.id ? { ...exit, closed: day } : exit));
          note("way", "Chairman", `${prior.holder} is closed from ${day}. A standing order still matches today. No new pass can use this way.`, "alert");
        }
        continue;
      }
      const made = makeExit(item);
      if ("error" in made) return { error: made.error };
      if (item.id && item.id !== made.ok.id) return { error: "That way out is not on this book." };
      if (exits.some((exit) => exit.id === made.ok.id)) continue;
      if (exits.length >= 40) return { error: "This book holds at most 40 ways out." };
      const exit = { ...made.ok, opened: day };
      exits.push(exit);
      note(
        "way",
        "Chairman",
        exit.way === "standing"
          ? `Standing order ${exit.holder} for ${exit.amount} ${exit.currency} on day ${exit.day}, account ${exit.account}. It is expected before the statement arrives.`
          : `${exit.holder} may pay from the ${exit.way === "app" ? "bank app" : "branch"}, up to ${exit.amount} ${exit.currency} on a pass written here first.`,
        "alert",
      );
    }
    next = { ...next, exits };
  }
  if (sent.exitsSet && !next.exitsSet) {
    if (role !== "chairman") return { error: "Only the owner can sign the ways out." };
    next = { ...next, exitsSet: true };
    const count = next.exits?.length ?? 0;
    note(
      "way",
      "Chairman",
      count === 0
        ? "The owner signed that the payment file is the only way money leaves. A bank app, a branch, or a standing order is an outside debit."
        : `The owner signed ${count} other ${count === 1 ? "way" : "ways"} out. Anything else is an outside debit.`,
      "ok",
    );
  }
  if (sent.answers && !sameJson(sent.answers, next.answers)) {
    if (role !== "chairman") return { error: "Only the owner files what the bank said." };
    let answers = { ...(next.answers ?? {}) };
    for (const lineId of Object.keys(sent.answers)) {
      if (answers[lineId]) continue;
      const line = (next.bankLines ?? []).find((item) => item.id === lineId);
      if (!line) return { error: "That line is not on the statement." };
      const outside = outsideLines(next.bankLines, listedPayments(), listedVendors(), next, next.exits, next.passes);
      if (!outside.some((item) => item.id === lineId)) return { error: "That debit is already in this book. It does not need an answer." };
      const incoming = sent.answers[lineId];
      const kind = incoming?.kind;
      if (kind !== "recalled" && kind !== "named") return { error: "Say whether the bank recalled it, or name who authorised it." };
      const text = cleanText(incoming?.note, 300);
      if (text.length < 12) return { error: "Write what the bank said. A short note is not an answer." };
      let holder = "";
      if (kind === "named") {
        holder = cleanText(incoming?.holder, 60);
        const doors = (next.exits ?? []).filter((exit) => (exit.way === "app" || exit.way === "branch") && !exit.closed && exit.holder === holder);
        if (doors.length === 0) return { error: "Name a person already on the bank app or the branch list. An unknown name does not answer the debit." };
        next = {
          ...next,
          exits: (next.exits ?? []).map((exit) => (exit.holder === holder && (exit.way === "app" || exit.way === "branch") && !exit.closed ? { ...exit, closed: day } : exit)),
        };
      }
      answers = { ...answers, [lineId]: { at: day, kind, holder, note: text } };
      note(
        "bank",
        "Chairman",
        kind === "recalled" ? `The bank recalled ${lineId}. ${text}` : `${holder} authorised ${lineId} outside the file. That way out is closed. ${text}`,
        "alert",
      );
    }
    next = { ...next, answers };
  }
  if (sent.passes && !sameJson(sent.passes, next.passes)) {
    if (role !== "chairman" && role !== "finance") return { error: "Only finance or the owner writes a pass." };
    const gap = watchGap(next, day);
    if (gap) return { error: gap };
    const prevPasses = next.passes ?? [];
    const added = sent.passes.filter((pass) => !pass.id || !prevPasses.some((item) => item.id === pass.id));
    if (added.length > 1) return { error: "Write one pass at a time." };
    if (added.length === 1) {
      const made = makePass(added[0], next.exits, prevPasses.length, day);
      if ("error" in made) return { error: made.error };
      if (who.trim() && who.trim() === made.ok.holder) return { error: "You cannot write a pass for yourself. Someone else holds the second key." };
      next = { ...next, passes: [...prevPasses, made.ok] };
      const pass = made.ok;
      note(
        "pass",
        roleById(role).label,
        `Pass ${pass.id} lets ${pass.holder} pay ${pass.amount} ${pass.currency} to ${pass.account} from the ${pass.way === "app" ? "bank app" : "branch"} on ${day} only. The narration has to carry ${pass.id}. This book does not send it.`,
        "ok",
      );
    }
  }
  return { ok: next };
}

/**
 * Builds the next ledger from what the browser asked for. The browser says what it wants.
 * The server writes the record: the date, who did it, the override mark, the receipt and the audit
 * trail all come from here, never from what was sent. Anything not asked for is kept as it was.
 */
export function authorChange(prev: Ledger, next: Ledger, role: Role, today: string, who = ""): { ok: Ledger } | { error: string } {
  const wantIssue = next.issue === true;
  const wantLook = next.look === true;
  let sent: Ledger = { ...next, role, issue: undefined, issueCurrency: undefined, look: undefined, seenOn: prev.seenOn };
  if (next.bankLines != null) {
    const cleaned = cleanBankLines(next.bankLines);
    if ("error" in cleaned) return cleaned;
    sent = { ...sent, bankLines: cleaned.ok };
  }
  if (next.orders != null) {
    const cleaned = cleanOrders(next.orders);
    if ("error" in cleaned) return cleaned;
    sent = { ...sent, orders: cleaned.ok };
  }
  sent = { ...sent, measured: prev.measured, billAt: prev.billAt };
  const base: Ledger = { ...prev, role };
  const refused = seatChange(base, sent, role);
  if (refused) return { error: refused };

  const actor = roleById(role).label;
  const trail: Audit[] = [];
  const note = (kind: string, who: string, text: string, tone: Audit["tone"]) => {
    trail.push({ id: `${kind}-${today}-${prev.audit.length + trail.length}`, at: today, actor: who, text, tone });
  };
  let out: Ledger = base;

  if (sent.line !== prev.line) {
    if (!(LINES as readonly number[]).includes(sent.line)) return { error: "That line is not on the list." };
    out = { ...out, line: sent.line };
    note("line", "Chairman", `Chairman line set at ${nairaFull(sent.line)}.`, "ok");
  }
  if (sent.industry !== prev.industry) {
    const result = setIndustry(out, sent.industry);
    if ("error" in result) return result;
    out = result.ok;
    note("industry", "Chairman", `Industry set to ${industryById(sent.industry).name}.`, "ok");
  }
  if (sent.rollout !== prev.rollout) {
    const result = setRollout(out, sent.rollout);
    if ("error" in result) return result;
    out = result.ok;
    note("rollout", "Chairman", `Rollout moved to step ${sent.rollout + 1}.`, "ok");
  }
  const wantFrozen = typeof sent.frozen === "boolean" ? sent.frozen : Boolean(prev.frozen);
  if (wantFrozen !== Boolean(prev.frozen)) {
    out = { ...out, frozen: wantFrozen };
    note(
      "freeze",
      "Chairman",
      wantFrozen ? "Payments frozen by the owner. Oasward will not release a payment until the owner lifts it." : "The freeze was lifted.",
      "alert",
    );
  }
  const wantWatch = typeof sent.watch === "boolean" ? sent.watch : Boolean(prev.watch);
  if (wantWatch !== Boolean(prev.watch)) {
    out = { ...out, watch: wantWatch };
    note(
      "watch",
      "Chairman",
      wantWatch
        ? "Account watch is on. A debit that is not a released bill, a standing order, or a pass written here holds every new release until you file what the bank said."
        : "Account watch is off. A debit outside this book will not hold the next release.",
      "ok",
    );
  }
  if (typeof sent.currency === "string" && sent.currency.toUpperCase() !== (prev.currency ?? "NGN")) {
    const code = sent.currency.toUpperCase();
    if (!(PAY_CURRENCIES as readonly string[]).includes(code)) return { error: "That currency is not on the list. Nothing was converted." };
    if (prev.issued) return { error: "The currency cannot change after a file is sealed." };
    out = { ...out, currency: payCurrency(code) };
    note("currency", "Chairman", `This book is ${code}. A figure is not converted into another currency.`, "ok");
  }
  if (Boolean(sent.deputySeal) !== Boolean(prev.deputySeal)) {
    out = { ...out, deputySeal: Boolean(sent.deputySeal) };
    note(
      "deputy",
      "Chairman",
      out.deputySeal
        ? "Finance may seal a file when every bill in it is at or under the line. A bill over the line stays with the owner."
        : "Only the owner seals the payment file.",
      "ok",
    );
  }
  if (Boolean(sent.pace) !== Boolean(prev.pace)) {
    out = { ...out, pace: Boolean(sent.pace) };
    note(
      "pace",
      "Chairman",
      out.pace
        ? "Pace is on. Finance may release a clean bill under the line. A red bill still waits. The truck was still not seen."
        : "Pace is off. Every live bill waits for the owner, including a clean one.",
      "ok",
    );
  }
  if (role === "chairman") {
    const gated = applyOwnerGates(out, sent, today, note);
    if ("error" in gated) return gated;
    out = gated.ok;
  }
  const brought = applyBrought(out, sent, role, note);
  if ("error" in brought) return brought;
  out = brought.ok;
  const ways = applyWays(out, sent, role, who, today, wantLook, note);
  if ("error" in ways) return ways;
  out = ways.ok;
  const paid = applyPaid(out, sent, role, who, note);
  if ("error" in paid) return paid;
  out = paid.ok;
  if (wantIssue) {
    const asked = typeof next.issueCurrency === "string" ? next.issueCurrency.toUpperCase() : (out.currency ?? "NGN");
    if (!(PAY_CURRENCIES as readonly string[]).includes(asked)) return { error: "That currency is not on the list. Nothing was converted." };
    const currency = payCurrency(asked);
    const gap = watchGap(out, today);
    if (gap) return { error: gap };
    const rows = fileInstructions(out, currency);
    const over = rows.some((row) => row.amount > out.line);
    if (role !== "chairman" && !(role === "finance" && out.deputySeal && !over)) {
      return { error: over && out.deputySeal ? "A bill over the line is sealed by the owner." : "Only the owner seals the payment file." };
    }
    const made = payFilePain(box().name || "Company", today, rows, currency);
    if (made.leftOut.length > 0) return { error: `Not sealed. ${made.leftOut[0]}` };
    if (made.count === 0) return { error: "Nothing in that currency fit the payment file. A released bill needs the plant account before it can be sealed." };
    const previous = sealFor(out, currency);
    const waiting = (previous?.ids ?? []).filter((id) => out.released[id] && !out.rejected[id] && !out.paid?.[id]);
    if (waiting.some((id) => !made.ids.includes(id))) return { error: "A bill already sealed is missing from this file." };
    const seals = { ...(out.seals ?? {}), [currency]: { at: today, ids: made.ids, total: made.total, currency } };
    out = { ...out, seals, issued: seals[out.currency ?? "NGN"] ?? out.issued };
    note("seal", role === "chairman" ? "Chairman" : "Finance", `Payment file sealed in ${currency}. ${made.count} payments, ${made.total}. A debit in ${currency} that is not one of these is outside the file.`, "ok");
  }
  for (const id of Object.keys(prev.kin)) {
    if (sent.kin[id] !== prev.kin[id]) return { error: "A tie already on the family list cannot be rewritten or removed." };
  }
  for (const id of Object.keys(sent.kin)) {
    if (id in prev.kin) continue;
    const sentence = cleanText(sent.kin[id], MAX_KIN);
    const result = addKin(out, id, sentence);
    if ("error" in result) return result;
    out = result.ok;
    note("kin", "Chairman", `Family list: ${vendorById(id).name}. ${sentence}`, "alert");
  }

  const decided = (id: string) => Boolean(prev.released[id] || prev.rejected[id]);
  const newReleases = Object.keys(sent.released).filter((id) => !prev.released[id]);
  const newRefusals = Object.keys(sent.rejected).filter((id) => !prev.rejected[id]);
  for (const id of newReleases) {
    if (decided(id) || newRefusals.includes(id)) return { error: "Already decided." };
    const payment = paymentById(id);
    const hard = flagsFor(payment, base).some((flag) => flag.severity === "hard");
    const reason = cleanText(sent.released[id]?.reason, MAX_REASON);
    if (hard && reason.length < 20) return { error: "Write why this hard stop is being overridden. At least 20 characters. It stays in the record." };
    out = { ...out, released: { ...out.released, [id]: { at: today, by: role, override: hard, reason } } };
    note(
      "rel",
      actor,
      hard ? `${actor} overrode the hard stop on ${id}. ${reason}` : `${actor} released ${id}.`,
      hard ? "alert" : "ok",
    );
  }
  for (const id of newRefusals) {
    if (decided(id)) return { error: "Already decided." };
    const payment = paymentById(id);
    const reason = cleanText(sent.rejected[id]?.reason, MAX_REASON);
    out = { ...out, rejected: { ...out.rejected, [id]: { at: today, by: role, override: false, reason } } };
    note("ref", actor, `${actor} refused ${id} · ${payment.purpose}. ${reason || "No reason written."}`, "alert");
  }
  out = tiePaid(out, who, note);

  for (const id of Object.keys(sent.proofs)) {
    if (JSON.stringify(sent.proofs[id]) === JSON.stringify(prev.proofs[id])) continue;
    const payment = paymentById(id);
    if (box().live && role !== "counter") return { error: "On a live company only a gate counter counts, under their own name." };
    // A counter's count is always under their own sign-in. Nobody can name them.
    const by = role === "counter" ? who.trim() : cleanText(sent.proofs[id]?.by, 80);
    if (!isCounter(by)) return { error: "Choose a person from the owner's list. A typed name is not a count." };
    if (box().live && by === payment.requestedBy) return { error: `${by} asked for this bill. They cannot count it.` };
    if (box().live && (out.counts?.[id] ?? []).includes(by)) return { error: "You already counted this." };
    const rawQty = Number(sent.proofs[id]?.qty);
    const qty = Number.isInteger(rawQty) && rawQty > 0 && rawQty <= 1_000_000_000 ? rawQty : 0;
    if (box().live && !qty) return { error: "Type how many you counted. The invoice number is not on this screen." };
    const counts = box().live ? { ...out.counts, [id]: [...new Set([...(out.counts?.[id] ?? []), by])] } : out.counts;
    const measured = box().live
      ? { ...(out.measured ?? {}), [id]: [...(out.measured?.[id] ?? []), { by, qty, at: today.includes("T") ? today.slice(0, 16) : nowStamp() }] }
      : out.measured;
    out = { ...out, proofs: { ...out.proofs, [id]: { at: today.slice(0, 10), by, enteredBy: role, ...(qty ? { qty } : {}) } }, ...(box().live ? { counts, measured } : {}) };
    const fault = countFault(payment, out);
    note(
      "proof",
      actor,
      fault ? `${by} was entered on ${id}. ${fault}` : `${by} counted ${id} at ${payment.site}. Entered by ${actor}.`,
      fault ? "alert" : "ok",
    );
  }

  if (sent.tickets && !sameJson(sent.tickets, prev.tickets)) {
    if (role !== "counter") return { error: "Only a gate counter files a gate ticket." };
    let tickets = { ...(out.tickets ?? {}) };
    for (const id of Object.keys(sent.tickets)) {
      if (tickets[id]) continue;
      const payment = paymentById(id);
      const ticketId = cleanText(sent.tickets[id]?.id, 40).toUpperCase().replace(/\s+/g, "");
      if (!/^[A-Z0-9-]{4,40}$/.test(ticketId)) return { error: "Write the gate ticket. Four characters at least." };
      if (Object.values(tickets).some((item) => item.id === ticketId)) return { error: "That gate ticket is already on another bill." };
      const by = who.trim();
      if (!by || by === payment.requestedBy) return { error: "The person who asked cannot file the gate ticket." };
      if (!isCounter(by)) return { error: "Only a person on the owner's gate list files a ticket." };
      tickets = { ...tickets, [id]: { id: ticketId, by } };
      note("ticket", actor, `${by} filed gate ticket ${ticketId} on ${id}. This program does not see the yard.`, "ok");
    }
    out = { ...out, tickets };
  }

  const filed = sent.reports.filter((report) => !prev.reports.some((item) => item.id === report.id));
  if (filed.length > 1) return { error: "File one note at a time." };
  if (filed.length === 1) {
    const body = cleanText(filed[0].body, MAX_NOTE);
    if (body.length < 12) return { error: "Write what you saw. A short note is not a record." };
    const receipt = `WR-${String(1000 + prev.reports.length).padStart(4, "0")}`;
    const witness = { ...(out.witness ?? {}) };
    for (const payment of listedPayments()) {
      const needle = payment.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(^|[^A-Za-z0-9])${needle}([^A-Za-z0-9]|$)`).test(body)) witness[payment.id] = receipt;
    }
    out = { ...out, reports: [{ id: `rep-${receipt}`, at: today, body, receipt }, ...prev.reports], witness };
    note("wit", `Witness ${receipt}`, "Note filed. No name was stored.", "alert");
  }

  return { ok: { ...out, role, issue: undefined, issueCurrency: undefined, look: undefined, audit: [...trail.reverse(), ...prev.audit] } };
}

export function addKin(ledger: Ledger, vendorId: string, sentence: string): { ok: Ledger } | { error: string } {
  const blocked = ownerOnly(ledger.role);
  if (blocked) return { error: blocked };
  const text = sentence.trim();
  if (text.length < 12) return { error: "Write who this company belongs to. A short note is not a record." };
  if (!listedVendors().some((vendor) => vendor.id === vendorId)) return { error: "That company is not on the list." };
  if ((!box().live && KIN[vendorId]) || ledger.kin[vendorId]) return { error: "This company is already on the family list." };
  return { ok: { ...ledger, kin: { ...ledger.kin, [vendorId]: text } } };
}

export function familyLines(ledger: Ledger): { id: string; name: string; line: string }[] {
  const ids = new Set<string>([...Object.keys(ledger.kin), ...(box().live ? [] : Object.keys(KIN))]);
  const rows: { id: string; name: string; line: string }[] = [];
  for (const id of ids) {
    const vendor = listedVendors().find((item) => item.id === id);
    if (!vendor) continue;
    rows.push({ id, name: vendor.name, line: ledger.kin[id] || KIN[id] || "" });
  }
  return rows;
}

export function mandateText(ledger: Ledger, company: string): string {
  const plants = ledger.plants ?? [];
  const accounts = plants.length ? plants.map((plant) => `${plant.name} · ${plant.account}${plant.bic ? ` · ${plant.bic}` : ""}`).join("\n") : "The accounts are named on the payment file.";
  const waiting = listedPayments().filter((payment) => ledger.released[payment.id] && !ledger.rejected[payment.id] && !ledger.paid?.[payment.id]);
  const rows = waiting.map((payment) => `${payment.id}  ${billMoney(payment, ledger.currency)} ${payment.amount}  ${vendorById(payment.vendorId).accountNumber}`).join("\n");
  const exits = ledger.exits ?? [];
  const standing = exits.filter((exit) => exit.way === "standing" && !exit.closed);
  const apps = exits.filter((exit) => exit.way === "app" && !exit.closed);
  const branches = exits.filter((exit) => exit.way === "branch" && !exit.closed);
  const today = todayStamp();
  const passes = (ledger.passes ?? []).filter((pass) => pass.at === today);
  const list = (items: Exit[], empty: string) => (items.length ? items.map((exit) => `${exit.holder} · up to ${exit.amount} ${exit.currency}${exit.account ? ` · ${exit.account} · day ${exit.day}` : ""}`).join("\n") : empty);
  return [
    `To the bank, for ${company || "this company"}.`,
    "Please set these accounts so they pay only a file of type pain.001, and refuse any debit whose reference is not on that file.",
    accounts,
    rows || "No released bill is waiting. The file will carry the reference of each bill you have released.",
    "Also refuse a debit from your own app, a branch, a card, or a standing order unless it is named below.",
    `Standing orders on our book:\n${list(standing, "None. Please refuse standing orders.")}`,
    `Bank app, and only when the narration carries one of today's passes:\n${list(apps, "Nobody. Please refuse the bank app.")}`,
    `Branch, and only when the narration carries one of today's passes:\n${list(branches, "Nobody. Please refuse a branch payment.")}`,
    passes.length
      ? `Passes for ${today} only:\n${passes.map((pass) => `${pass.id} · ${pass.amount} ${pass.currency} · ${pass.account} · ${pass.holder}`).join("\n")}`
      : `No pass was written for ${today}. Please refuse an app or branch debit today.`,
    "The person who uploads the file will read the seal back before it is sent. Please confirm in writing when this restriction is on the account.",
    "We do not sit on the account. A debit you pay outside this letter is the subject of the next letter, and we will not release anything else until you answer it.",
  ].join("\n");
}

export function roleById(id: Role) {
  const role = ROLES.find((item) => item.id === id);
  if (!role) throw new Error(`Unknown role ${id}`);
  return role;
}

const ROLES_SET = new Set<Role>(ROLES.map((r) => r.id));

function keptSeals(value: unknown): Partial<Record<PayCurrency, IssuedFile>> | undefined {
  if (!value || typeof value !== "object") return undefined;
  const seals: Partial<Record<PayCurrency, IssuedFile>> = {};
  for (const code of PAY_CURRENCIES) {
    const item = (value as Record<string, Partial<IssuedFile>>)[code];
    if (!item || !Array.isArray(item.ids) || typeof item.total !== "number" || typeof item.at !== "string") continue;
    seals[code] = { at: item.at, ids: item.ids.filter((id) => typeof id === "string"), total: item.total, currency: code };
  }
  return Object.keys(seals).length ? seals : undefined;
}

function keepAnswers(value: object): Record<string, BankAnswer> | undefined {
  const answers: Record<string, BankAnswer> = {};
  for (const [id, item] of Object.entries(value)) {
    const kept = keepAnswer(item);
    if (kept && /^[A-Za-z0-9-]{1,40}$/.test(id)) answers[id] = kept;
  }
  return Object.keys(answers).length ? answers : undefined;
}

export function loadLedger(raw: string | null): Ledger {
  if (!raw) return initialLedger();
  let parsed: Partial<Ledger>;
  try {
    parsed = JSON.parse(raw) as Partial<Ledger>;
  } catch {
    throw new Error("The record did not open. Nothing was replaced.");
  }
  const role = ROLES_SET.has(parsed.role as Role) ? (parsed.role as Role) : "chairman";
  const line = LINES.includes(parsed.line as (typeof LINES)[number]) ? (parsed.line as number) : LINES[1];
  const banks = Array.isArray(parsed.bankLines) ? cleanBankLines(parsed.bankLines) : null;
  const orders = Array.isArray(parsed.orders) ? cleanOrders(parsed.orders) : null;
  const bankKept = banks && "ok" in banks && banks.ok.length > 0 ? { bankLines: banks.ok } : {};
  const orderKept = orders && "ok" in orders && orders.ok.length > 0 ? { orders: orders.ok } : {};
  return {
    role,
    line,
    released: isRecord(parsed.released) ? parsed.released : {},
    rejected: isRecord(parsed.rejected) ? parsed.rejected : {},
    proofs: isRecord(parsed.proofs) ? parsed.proofs : {},
    reports: Array.isArray(parsed.reports) ? parsed.reports : [],
    audit: Array.isArray(parsed.audit) ? parsed.audit : [],
    kin: kinRecord(parsed.kin),
    industry: INDUSTRIES.some((item) => item.id === parsed.industry) ? (parsed.industry as string) : "oil",
    rollout: typeof parsed.rollout === "number" && parsed.rollout >= 0 && parsed.rollout < ROLLOUT.length ? parsed.rollout : 0,
    frozen: parsed.frozen === true,
    watch: parsed.watch === true,
    exitsSet: parsed.exitsSet === true,
      ...(typeof parsed.seenOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.seenOn) ? { seenOn: parsed.seenOn } : {}),
      ...(Array.isArray(parsed.exits) ? { exits: parsed.exits.map((item) => keepExit(item)).filter((item): item is Exit => item !== null).slice(0, 40) } : {}),
      ...(Array.isArray(parsed.passes) ? { passes: parsed.passes.map((item) => keepPass(item)).filter((item): item is Pass => item !== null).slice(0, 200) } : {}),
      ...(parsed.answers && typeof parsed.answers === "object" ? { answers: keepAnswers(parsed.answers) } : {}),
      deputySeal: parsed.deputySeal === true,
      pace: parsed.pace === true,
      ...(typeof parsed.currency === "string" && (PAY_CURRENCIES as readonly string[]).includes(parsed.currency) ? { currency: parsed.currency as PayCurrency } : {}),
      ...(parsed.issued && Array.isArray(parsed.issued.ids) && typeof parsed.issued.total === "number" && typeof parsed.issued.at === "string" && (PAY_CURRENCIES as readonly string[]).includes(parsed.issued.currency) ? { issued: { at: parsed.issued.at, ids: parsed.issued.ids.filter((id) => typeof id === "string"), total: parsed.issued.total, currency: parsed.issued.currency } } : {}),
      ...(keptSeals(parsed.seals) ? { seals: keptSeals(parsed.seals) } : {}),
      ...(Array.isArray(parsed.plants) ? { plants: parsed.plants.filter((item) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.account === "string").slice(0, 40) } : {}),
      ...(Array.isArray(parsed.ceilings) ? { ceilings: parsed.ceilings.filter((item) => item && /^[a-z]{3,24}$/.test(item.goods) && Number.isInteger(item.unitNaira)).slice(0, 40) } : {}),
      ...(isRecord(parsed.tickets) ? { tickets: parsed.tickets } : {}),
      ...(isRecord(parsed.registry) ? { registry: parsed.registry } : {}),
      ...bankKept,
      ...orderKept,
  };
}

function isRecord(value: unknown): value is Record<string, never> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function kinRecord(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const kin: Record<string, string> = {};
  for (const [id, line] of Object.entries(value)) {
    if (typeof line === "string" && line.trim()) kin[id] = line.trim();
  }
  return kin;
}

export function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nowStamp(): string {
  return new Date().toISOString().slice(0, 16);
}

/** A gate counter is not shown the amount, the invoice, or a bank account. A witness is not shown a bank account. */
export function hideInvoiceNumbers<T extends { payments: Payment[]; vendors?: Vendor[] }>(book: T, role: Role): T {
  const counter = role === "counter";
  const blind = counter || role === "witness";
  if (!blind) return book;
  return {
    ...book,
    payments: book.payments.map((payment) => (counter ? { ...payment, qty: undefined, amount: 0, poAmount: null, invoice: "" } : payment)),
    vendors: (book.vendors ?? []).map((vendor) => ({
      ...vendor,
      accountNumber: "",
      accountName: "",
      bank: "",
      tin: "",
      cac: "",
      directors: "",
    })),
  };
}
