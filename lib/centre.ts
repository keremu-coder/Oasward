import { trailBroken } from "./chain";
import {
  OFFICERS,
  chainFor,
  flagsFor,
  goodsOf,
  hasRealCount,
  isLiveBook,
  listedPayments,
  listedVendors,
  naira,
  nairaFull,
  priceJump,
  statusOf,
  supplierChecks,
  vendorById,
  type Audit,
  type Ledger,
  type Payment,
  type Vendor,
} from "./ledger";

export type Level = "lockdown" | "high" | "watch" | "quiet";

export function openBills(ledger: Ledger): Payment[] {
  return listedPayments().filter((payment) => {
    const status = statusOf(payment, ledger);
    return status !== "released" && status !== "rejected";
  });
}

export function moneyBoard(ledger: Ledger): { atRisk: number; stopped: number; held: number; hard: number } {
  let atRisk = 0;
  let stopped = 0;
  let held = 0;
  let hard = 0;
  for (const payment of listedPayments()) {
    const status = statusOf(payment, ledger);
    if (status === "rejected") stopped += payment.amount;
    else if (status !== "released") held += payment.amount;
    if (status === "hard" || status === "needs-owner") atRisk += payment.amount;
    if (status === "hard") hard += 1;
  }
  return { atRisk, stopped, held, hard };
}

export function threatLevel(ledger: Ledger): { level: Level; title: string; sentence: string } {
  if (ledger.frozen) {
    return {
      level: "lockdown",
      title: "Lockdown",
      sentence: "Every payment is frozen. Nothing leaves until you lift it.",
    };
  }
  const board = moneyBoard(ledger);
  if (board.hard > 0 && (board.hard >= 3 || board.atRisk >= ledger.line)) {
    return {
      level: "high",
      title: "High",
      sentence: `${board.hard} hard stop${board.hard === 1 ? "" : "s"}. ${nairaFull(board.atRisk)} is still in the queue on a red bill or an officer’s bill.`,
    };
  }
  if (board.hard > 0 || board.atRisk > 0) {
    return {
      level: "watch",
      title: "Watch",
      sentence: "Something in the queue still needs you. It is not clear.",
    };
  }
  return {
    level: "quiet",
    title: "Quiet",
    sentence: "No open bill is on a hard stop, and no officer’s bill is waiting. This is the book, not the bank.",
  };
}

export type ThreatRow = { id: string; amount: number; title: string; detail: string };

export function topThreats(ledger: Ledger, limit = 5): ThreatRow[] {
  return openBills(ledger)
    .map((payment) => {
      const flag = flagsFor(payment, ledger).find((item) => item.severity === "hard");
      return flag
        ? { id: payment.id, amount: payment.amount, title: flag.title, detail: `${vendorById(payment.vendorId).name}. ${flag.detail}` }
        : null;
    })
    .filter((row): row is ThreatRow => row !== null)
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export function activityFeed(ledger: Ledger): Audit[] {
  return ledger.audit.slice(0, 12);
}

export type PriceRow = {
  id: string;
  goods: string;
  vendor: string;
  amount: number;
  normal: number | null;
  above: number;
  sentence: string;
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function priceRows(ledger: Ledger): PriceRow[] {
  const payments = listedPayments().filter((payment) => !ledger.rejected[payment.id]);
  return payments
    .map((payment) => {
      const goods = goodsOf(payment);
      const peers = payments.filter((other) => other.id !== payment.id && goodsOf(other) === goods);
      const jump = priceJump(payment);
      if (goods === "other" || peers.length === 0) {
        return {
          id: payment.id,
          goods,
          vendor: vendorById(payment.vendorId).name,
          amount: payment.amount,
          normal: null,
          above: 0,
          sentence:
            goods === "other"
              ? "These goods are not on the named list, so there is no normal price."
              : jump
                ? `No other ${goods} bill to set a normal total. The unit price is more than double the last unit price on file.`
                : `No other ${goods} bill yet. There is no normal price to beat.`,
        };
      }
      const normal = median(peers.map((other) => other.amount));
      const above = Math.max(0, payment.amount - normal);
      const base =
        above === 0
          ? `At or under the middle of the other ${goods} bills (${nairaFull(normal)}). This compares bill totals, not a unit price.`
          : `${nairaFull(above)} above the middle of the other ${goods} bills (${nairaFull(normal)}). This compares bill totals, not a unit price.`;
      return {
        id: payment.id,
        goods,
        vendor: vendorById(payment.vendorId).name,
        amount: payment.amount,
        normal,
        above,
        sentence: jump ? `${base} The unit price is also more than double the last unit price on file.` : base,
      };
    })
    .sort((a, b) => b.above - a.above || b.amount - a.amount || a.id.localeCompare(b.id));
}

export function nairaAboveNormal(rows: PriceRow[]): number {
  return rows.reduce((sum, row) => sum + row.above, 0);
}

export type InsiderRow = {
  name: string;
  seat: string;
  bills: number;
  hard: number;
  splits: number;
  repeats: string[];
  sentence: string;
};

export function insiderRows(ledger: Ledger): InsiderRow[] {
  const seeded = isLiveBook() ? [] : OFFICERS.map((officer) => officer.name);
  const names = new Set<string>([...seeded, ...listedPayments().map((payment) => payment.requestedBy)]);
  return [...names]
    .map((name) => {
      const seat = OFFICERS.find((officer) => officer.name === name)?.seat ?? "Staff";
      const bills = listedPayments().filter((payment) => payment.requestedBy === name);
      const hard = bills.filter((payment) => statusOf(payment, ledger) === "hard").length;
      const splits = bills.filter((payment) => payment.splitGroup).length;
      const counts = new Map<string, number>();
      for (const payment of bills) counts.set(payment.vendorId, (counts.get(payment.vendorId) ?? 0) + 1);
      const repeats = [...counts.entries()].filter(([, count]) => count >= 2).map(([id]) => vendorById(id).name);
      const sentence =
        bills.length === 0
          ? "No bill in this queue was asked for by this seat."
          : `${bills.length} bill${bills.length === 1 ? "" : "s"}, ${hard} on a hard stop${splits ? `, ${splits} in a split` : ""}${repeats.length ? `. Repeat: ${repeats.join(", ")}` : "."}`;
      return { name, seat, bills: bills.length, hard, splits, repeats, sentence };
    })
    .sort((a, b) => b.hard - a.hard || b.splits - a.splits || b.bills - a.bills || a.name.localeCompare(b.name));
}

export type AlertRow = { id: string; title: string; detail: string; amount: number };

export function ceoAlerts(ledger: Ledger): AlertRow[] {
  return listedPayments()
    .filter((payment) => {
      const status = statusOf(payment, ledger);
      return status !== "released" && status !== "rejected" && (status === "hard" || payment.amount >= ledger.line);
    })
    .map((payment) => {
      const flag = flagsFor(payment, ledger).find((item) => item.severity === "hard");
      const vendor = vendorById(payment.vendorId).name;
      return {
        id: payment.id,
        amount: payment.amount,
        title: `${payment.id} · ${naira(payment.amount)} · ${vendor}`,
        detail: flag?.title ?? `Over the chairman line of ${nairaFull(ledger.line)}.`,
      };
    })
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));
}

export type MatchRow = { id: string; vendor: string; order: string; gate: string; invoice: string; agrees: boolean };

export function threeWay(ledger: Ledger): MatchRow[] {
  return listedPayments().map((payment) => {
    const links = chainFor(payment, ledger);
    const order = links.find((link) => link.id === "order");
    const gate = links.find((link) => link.id === "gate");
    const orderOk = order?.state === "done";
    const gateOk = !payment.needsField || (gate?.state === "done" && hasRealCount(payment, ledger));
    return {
      id: payment.id,
      vendor: vendorById(payment.vendorId).name,
      order: order?.detail ?? "",
      gate: gate?.detail ?? "",
      invoice: `${payment.invoice} · ${nairaFull(payment.amount)}`,
      agrees: Boolean(orderOk && gateOk),
    };
  });
}

export type StockRow = { goods: string; bills: number; counted: number; openNaira: number; releasedNaira: number; holders: string[] };

export function materials(ledger: Ledger): StockRow[] {
  const groups = new Map<string, Payment[]>();
  for (const payment of listedPayments()) {
    const goods = goodsOf(payment);
    if (goods === "other") continue;
    const list = groups.get(goods) ?? [];
    list.push(payment);
    groups.set(goods, list);
  }
  return [...groups.entries()]
    .map(([goods, bills]) => {
      const open = bills.filter((payment) => {
        const status = statusOf(payment, ledger);
        return status !== "released" && status !== "rejected";
      });
      const released = bills.filter((payment) => statusOf(payment, ledger) === "released");
      return {
        goods,
        bills: bills.length,
        counted: bills.filter((payment) => hasRealCount(payment, ledger)).length,
        openNaira: open.reduce((sum, payment) => sum + payment.amount, 0),
        releasedNaira: released.reduce((sum, payment) => sum + payment.amount, 0),
        holders: [...new Set(open.map((payment) => payment.requestedBy))],
      };
    })
    .sort((a, b) => b.openNaira - a.openNaira || a.goods.localeCompare(b.goods));
}

export type RecordState = "empty" | "unsealed" | "intact" | "broken";

export function recordState(items: Audit[]): RecordState {
  if (items.length === 0) return "empty";
  if (items.every((item) => !item.link)) return "unsealed";
  return trailBroken(items) ? "broken" : "intact";
}

export function recordSentence(state: RecordState): string {
  if (state === "empty") return "There is no history yet.";
  if (state === "unsealed") return "This copy has not been sealed yet. The next change you make seals the history. A line changed by hand after that will fail this check.";
  if (state === "broken") return "A line in the history does not match the one before it. Do not trust this copy.";
  return "Every line matches the one before it. Nothing in this history was edited.";
}

export function weeklyLines(ledger: Ledger, company: string): string[] {
  const board = moneyBoard(ledger);
  const level = threatLevel(ledger);
  const threats = topThreats(ledger, 5);
  const above = nairaAboveNormal(priceRows(ledger));
  return [
    `${company}. The week in this book.`,
    `Threat: ${level.title}. ${level.sentence}`,
    `Money still at risk on a red bill or an officer’s bill: ${nairaFull(board.atRisk)}.`,
    `Money refused in this book: ${nairaFull(board.stopped)}. A refusal is not a bank reversal. The bank still pays only what a person sends.`,
    `Bill totals sitting above the middle price of the same goods: ${nairaFull(above)}. That is not a unit-price audit, except where a unit price is already on the bill.`,
    threats.length === 0 ? "No open hard stop." : `Top threats: ${threats.map((row) => `${row.id} ${row.title}`).join("; ")}.`,
    ledger.frozen ? "Lockdown is on." : "Lockdown is off.",
    "This page is the book on this device. It works with no signal. It does not move money.",
  ];
}

export function freshVendor(input: { name: string; tin: string; tinValid: boolean; accountName: string; accountNumber: string; directors: string; shelf: boolean }): Vendor {
  const name = input.name.trim() || "Unnamed vendor";
  return {
    id: `draft-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
    cac: "Not checked",
    tin: input.tin.trim() || "Not written",
    tinValid: input.tinValid,
    incorporated: "Not written",
    firstPaid: "Not written",
    shelf: input.shelf,
    bank: "Not written",
    accountName: input.accountName.trim() || name,
    accountNumber: input.accountNumber.trim() || "draft-account",
    directors: input.directors.trim() || "Not written",
    historicalPaid: 0,
  };
}

export function knownVendors(): Vendor[] {
  return listedVendors();
}
