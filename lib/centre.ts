import { trailBroken } from "./chain";
import { billMoney, coverMap, dueRows, excusedNaira, lineMoney, outsideLines, PAY_CURRENCIES, reflect, sealFor, type CashPicture, type PayCurrency } from "./bank";
import {
  OFFICERS,
  chainFor,
  doorsLeftOpen,
  flagsFor,
  goodsOf,
  hasRealCount,
  isLiveBook,
  listedPayments,
  listedVendors,
  naira,
  nairaFull,
  priceJump,
  provenPrice,
  statusOf,
  supplierChecks,
  todayStamp,
  vendorById,
  type Audit,
  type Ledger,
  type Payment,
  type Vendor,
} from "./ledger";

/** "unverified" = nothing bad found, but the bank has not been checked (or only partly). It is never shown as safe. */
export type Level = "lockdown" | "high" | "watch" | "unverified" | "quiet";

export type BankView = {
  /** missing: no statement brought in. unproved: brought in, but with no running balance, so a left-out line would not show.
   *  gap: brought in and something left that is not one released bill. matched: brought in, balances follow, nothing outside a released bill. */
  state: "missing" | "unproved" | "gap" | "matched";
  /** Naira that left, or may have left, and is not one released bill (after excused lines). 0 unless a statement is brought in. */
  unknown: number;
  gapHigh: boolean;
};

/** What the bank evidence in this book can and cannot support. One place, so Home and the Command centre say the same thing. */
export function bankView(ledger: Ledger): BankView {
  const cash = cashPicture(ledger);
  if (!cash.brought) return { state: "missing", unknown: 0, gapHigh: false };
  const excused = excusedNaira(ledger.bankLines, listedPayments(), listedVendors(), ledger, ledger.exits, ledger.passes);
  const unknown = Math.max(0, cash.leftWithoutBookNaira + cash.leftAfterNoNaira + cash.untiedNaira + cash.unresolvedNaira + cash.openNaira + cash.besideNaira - excused);
  const gapHigh = cash.leftAfterNoNaira > 0 || unknown >= ledger.line;
  if (unknown > 0 || cash.leftAfterNoNaira > 0) return { state: "gap", unknown, gapHigh };
  return { state: cash.proved ? "matched" : "unproved", unknown: 0, gapHigh: false };
}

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
    if (status === "released" && isLiveBook() && !ledger.paid?.[payment.id]) atRisk += payment.amount;
    if (status === "hard") hard += 1;
  }
  return { atRisk, stopped, held, hard };
}

export function cashPicture(ledger: Ledger): CashPicture {
  return reflect(ledger.bankLines, listedPayments(), listedVendors(), ledger);
}

export type TodayCard = {
  id: string;
  title: string;
  line: string;
  action: "open" | "seal" | "bank" | "lift" | "wait";
  billId?: string;
  currency?: PayCurrency;
};

/** One thing for this seat. The rest of the book stays behind it. */
export function todayCards(ledger: Ledger): TodayCard[] {
  if (ledger.frozen) {
    return [{ id: "held", title: "Everything is held", line: "Nothing leaves until this is lifted.", action: ledger.role === "chairman" ? "lift" : "wait" }];
  }
  if (ledger.role !== "chairman" && ledger.role !== "finance") return [];
  if (ledger.watch && !ledger.exitsSet) {
    return [{
      id: "ways",
      title: "Name the other ways out",
      line: ledger.role === "chairman"
        ? "The bank app, a branch, and a standing order walk around the file until you name them, or sign that the file is the only way."
        : "The owner has to name the other ways out, or sign that the file is the only way, before anything leaves.",
      action: "bank",
    }];
  }
  if (ledger.watch) {
    const outside = outsideLines(ledger.bankLines, listedPayments(), listedVendors(), ledger, ledger.exits, ledger.passes).find((line) => !ledger.answers?.[line.id]);
    if (outside) {
      return [{ id: outside.id, title: "A debit left outside this book", line: "The letter is written. File what the bank said. Nothing else leaves until you do.", action: "bank" }];
    }
  }
  if (ledger.watch) {
    const outside = accountHistory(ledger).find((row) => row.tone === "alert");
    if (outside) {
      return [{ id: outside.id, title: "One payment was not in your file", line: "Open the account. The letter is there. File what the bank said.", action: "bank" }];
    }
    if (cashPicture(ledger).brought && !cashPicture(ledger).proved) {
      return [{ id: "gap", title: "The statement can hide a line", line: "It has no running balance. Paste the one with the balance column.", action: "bank" }];
    }
  }
  const waitingBill = ceoAlerts(ledger).find((row) => listedPayments().some((payment) => payment.id === row.id));
  if (waitingBill) {
    const payment = listedPayments().find((item) => item.id === waitingBill.id);
    const large = Boolean(payment && payment.amount >= ledger.line);
    return [{
      id: waitingBill.id,
      title: large ? "A large bill is waiting" : "A bill needs a look",
      line: payment ? vendorById(payment.vendorId).name : "Open it when you are ready.",
      action: "open",
      billId: waitingBill.id,
    }];
  }
  const canSeal = ledger.role === "chairman" || (ledger.role === "finance" && ledger.deputySeal);
  if (canSeal) {
    for (const code of PAY_CURRENCIES) {
      const ready = listedPayments().filter(
        (payment) => ledger.released[payment.id] && !ledger.rejected[payment.id] && !ledger.paid?.[payment.id] && billMoney(payment, ledger.currency) === code,
      );
      const sealed = new Set(sealFor(ledger, code)?.ids ?? []);
      const missing = ready.filter((payment) => !sealed.has(payment.id));
      if (missing.length === 0) continue;
      const big = missing.find((payment) => payment.amount > ledger.line);
      if (big) {
        return [{ id: big.id, title: "A large payment needs your seal", line: vendorById(big.vendorId).name, action: "open", billId: big.id }];
      }
      return [{
        id: `seal-${code}`,
        title: "The file is ready",
        line: missing.length === 1 ? "One payment, under the line." : `${missing.length} payments, all under the line.`,
        action: "seal",
        currency: code,
      }];
    }
  }
  if (ledger.watch) {
    const newest = (ledger.bankLines ?? []).reduce((max, row) => (row.date > max ? row.date : max), "");
    if (newest < todayStamp() && (ledger.seenOn ?? "") < todayStamp()) {
      return [{ id: "dark", title: "The account has not been seen today", line: "Paste the statement, even if nothing new has left. One step.", action: "bank" }];
    }
  }
  return [];
}

/** The one sentence for a quiet morning. It is a count from this book, not a promise about the bank. */
export function growthLine(ledger: Ledger): string {
  const cash = cashPicture(ledger);
  const excused = excusedNaira(ledger.bankLines, listedPayments(), listedVendors(), ledger, ledger.exits, ledger.passes);
  const outside = Math.max(0, cash.leftWithoutBookNaira + cash.leftAfterNoNaira + cash.untiedNaira + cash.unresolvedNaira + cash.openNaira + cash.besideNaira - excused);
  if (cash.brought && outside > 0) {
    return `${nairaFull(outside)} on this paste is not one released bill. Call the bank about that. This is the paste, not the bank.`;
  }
  const openDoor = doorsLeftOpen(ledger);
  if (openDoor) return `${openDoor} Take the bank the letter that asks it to pay only the sealed file. Until the bank writes back that it will, this book cannot stop that.`;
  if (!ledger.pace && ledger.role === "chairman") {
    return "Every live bill waits for you, including a clean one. Let finance move a clean bill under the line. A red bill still waits. The truck is still not seen.";
  }
  if (ledger.pace) {
    return "Pace is on. A clean bill under the line can move the same day. A red bill still waits for you. No bank pays only this file until it confirms the letter.";
  }
  return "Nothing in this book is waiting on you. No bank pays only this file yet.";
}

export function growthLines(ledger: Ledger): string[] {
  const board = moneyBoard(ledger);
  const released = listedPayments().filter((payment) => ledger.released[payment.id] && !ledger.rejected[payment.id] && payment.amount < ledger.line);
  const days = released
    .map((payment) => dayGap(payment.date, ledger.released[payment.id]?.at ?? ""))
    .filter((gap): gap is number => gap !== null)
    .sort((a, b) => a - b);
  const median = days.length ? days[Math.floor((days.length - 1) / 2)] : null;
  return [
    growthLine(ledger),
    released.length
      ? `${released.length} ${released.length === 1 ? "bill" : "bills"} under the line ${released.length === 1 ? "is" : "are"} released here${median === null ? "" : `, the middle one ${median} ${median === 1 ? "day" : "days"} after its date`}.`
      : "No bill under the line has been released in this book yet.",
    `${nairaFull(board.atRisk)} is still waiting on a red bill or an officer’s bill.`,
    ledger.bankAck?.ref
      ? `The bank wrote ${ledger.bankAck.ref}. That reference is not an agreement to refuse every other debit.`
      : "No bank has agreed to pay only the sealed file.",
  ];
}

function dayGap(from: string, to: string): number | null {
  const left = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const right = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  return Math.round(Math.abs(left - right) / 86400000);
}

export function threatLevel(ledger: Ledger): { level: Level; title: string; sentence: string } {
  if (ledger.frozen) {
    return {
      level: "lockdown",
      title: "Payments frozen",
      sentence: "The payment freeze is on. Oasward will not release a payment until you lift it. Payments made outside Oasward are not affected.",
    };
  }
  const board = moneyBoard(ledger);
  const bank = bankView(ledger);
  const cashSentence = `${nairaFull(bank.unknown)} left, or may have left, and is not one released bill. This is the statement on the book, not a hold on the account.`;
  if ((bank.state === "gap" && bank.gapHigh) || (board.hard > 0 && (board.hard >= 3 || board.atRisk >= ledger.line))) {
    return {
      level: "high",
      title: "High",
      sentence:
        bank.state === "gap"
          ? `${cashSentence} ${board.hard} hard stop${board.hard === 1 ? "" : "s"} still in the queue.`
          : `${board.hard} hard stop${board.hard === 1 ? "" : "s"}. ${nairaFull(board.atRisk)} is still in the queue on a red bill or an officer’s bill.`,
    };
  }
  if (bank.state === "gap" || board.hard > 0 || board.atRisk > 0) {
    return {
      level: "watch",
      title: "Watch",
      sentence: bank.state === "gap" ? cashSentence : "Something in the queue still needs you. It is not clear.",
    };
  }
  if (bank.state === "matched") {
    return {
      level: "quiet",
      title: "Matched on this statement",
      sentence:
        "Every debit on the statement you brought in is on a released bill, and each balance follows the one above it. This is one statement only. It is not a hold on the account, and an account you did not bring in is not checked.",
    };
  }
  if (bank.state === "unproved") {
    return {
      level: "unverified",
      title: "Bank only partly checked",
      sentence:
        "No bill is on a hard stop, and no debit on the statement sits outside a released bill. But the statement has no running balance, so a line that was left out would not show. This does not show the bank is clean.",
    };
  }
  return {
    level: "unverified",
    title: "Bank not checked",
    sentence:
      "No bill is on a hard stop and no officer’s bill is waiting. No bank statement has been brought in, so Oasward cannot see what left the bank. This does not show the company is safe.",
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

export function priceRows(ledger: Ledger): PriceRow[] {
  const payments = listedPayments().filter((payment) => !ledger.rejected[payment.id]);
  return payments
    .map((payment) => {
      const goods = goodsOf(payment);
      const jump = provenPrice(payment, ledger);
      const vendor = vendorById(payment.vendorId).name;
      if (!jump) {
        return {
          id: payment.id,
          goods,
          vendor,
          amount: payment.amount,
          normal: null,
          above: 0,
          sentence:
            goods === "other"
              ? "These goods are not on the named list, so no price is compared."
              : "Not enough earlier quantities for this thing. A bigger total is not called a higher price.",
        };
      }
      const sample = priceJump(payment) !== null;
      const qty = sample ? payment.amount / jump.now : payment.qty ?? 0;
      const above = Math.max(0, Math.round((jump.now - jump.last) * qty));
      return {
        id: payment.id,
        goods,
        vendor,
        amount: payment.amount,
        normal: jump.last,
        above,
        sentence: sample
          ? `No other ${goods} bill with a quantity. The unit price is more than double the last unit price on file.`
          : `The unit price is more than double the highest of at least two earlier ${goods} prices. Totals were not compared.`,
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
  const bills = listedPayments()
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
    });
  const called = ledger.watch ? accountHistory(ledger).filter((row) => row.tone === "alert") : [];
  return [...called.map((row) => ({ id: row.id, amount: row.amount, title: row.title, detail: row.detail })), ...bills].sort(
    (a, b) => b.amount - a.amount || a.id.localeCompare(b.id),
  );
}

export type HistoryRow = { id: string; date: string; amount: number; title: string; detail: string; tone: "alert" | "ok" | "mute" };

/** The account, newest first. Same shape as a donor looking back at their own gifts. */
export function accountHistory(ledger: Ledger): HistoryRow[] {
  const lines = ledger.bankLines ?? [];
  if (lines.length === 0) return [];
  const cash = cashPicture(ledger);
  const unseen = new Set(cash.unseen.map((line) => line.id));
  const after = new Set(cash.afterNo.map((match) => match.lineId));
  const matched = new Map(cash.matches.map((match) => [match.lineId, match.billId]));
  const beside = new Set(cash.beside.map((line) => line.id));
  const standing = new Set(cash.standing.map((line) => line.id));
  const untied = new Set(cash.untied.map((line) => line.id));
  const cover = coverMap(lines, ledger.exits, ledger.passes);
  return [...lines]
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .map((line) => {
      const name = line.narration || line.account || "No narration";
      const answer = ledger.answers?.[line.id];
      const hit = cover.get(line.id);
      if (line.direction === "in") {
        return { id: line.id, date: line.date, amount: line.amount, title: "Money in", detail: name, tone: "mute" as const };
      }
      if (answer && !matched.has(line.id)) {
        const title = answer.kind === "recalled" ? "Recalled" : `Named · ${answer.holder}`;
        return { id: line.id, date: line.date, amount: line.amount, title, detail: `${name}. ${answer.note}`, tone: "mute" as const };
      }
      if ((unseen.has(line.id) || untied.has(line.id)) && hit?.kind === "pass") {
        const where = hit.way === "app" ? "Bank app" : "Branch";
        return { id: line.id, date: line.date, amount: line.amount, title: where, detail: `${name}. Pass ${hit.id} for ${hit.holder}. It was written here before it left.`, tone: "ok" as const };
      }
      if ((unseen.has(line.id) || untied.has(line.id)) && hit?.kind === "standing") {
        return { id: line.id, date: line.date, amount: line.amount, title: "Standing order", detail: `${name}. ${hit.holder} is on this book. It was expected before the statement.`, tone: "ok" as const };
      }
      if (unseen.has(line.id)) {
        const sealed = sealFor(ledger, lineMoney(line)) ? ` It was not in the sealed ${lineMoney(line)} file.` : "";
        return { id: line.id, date: line.date, amount: line.amount, title: "Call the bank", detail: `${name}. This debit matches no bill.${sealed} It is not a pass or a standing order on this book. Ask the bank to stop it or recall it. File what the bank said. Nothing else leaves until you do.`, tone: "alert" as const };
      }
      if (after.has(line.id)) {
        return { id: line.id, date: line.date, amount: line.amount, title: "Call the bank", detail: `${name}. This matches ${matched.get(line.id)}, which this book had not released. Ask the bank to stop it or recall it.`, tone: "alert" as const };
      }
      if (matched.has(line.id)) {
        const billId = matched.get(line.id) ?? "";
        const sealed = sealFor(ledger, lineMoney(line));
        if (sealed && !sealed.ids.includes(billId)) {
          return { id: line.id, date: line.date, amount: line.amount, title: "Call the bank", detail: `${name}. This matches ${billId}, and that bill was not in the sealed ${lineMoney(line)} file. Ask the bank to stop it or recall it.`, tone: "alert" as const };
        }
        return { id: line.id, date: line.date, amount: line.amount, title: billId || "Matched", detail: `${name}. On a released bill${sealed ? " that was in the sealed file" : ""}.`, tone: "ok" as const };
      }
      if (untied.has(line.id)) {
        return { id: line.id, date: line.date, amount: line.amount, title: "Call the bank", detail: `${name}. This debit has no account this book knows. It still left. Ask the bank to stop it or recall it.`, tone: "alert" as const };
      }
      if (beside.has(line.id)) {
        return { id: line.id, date: line.date, amount: line.amount, title: "Call the bank", detail: `${name}. The amount fits a bill. The reference is not that bill. Ask the bank which payment this was.`, tone: "alert" as const };
      }
      if (standing.has(line.id)) {
        return { id: line.id, date: line.date, amount: line.amount, title: "Named, not this door", detail: `${name}. This matches a payment you named. It did not pass this book.`, tone: "mute" as const };
      }
      if (line.direction === "open") {
        return { id: line.id, date: line.date, amount: line.amount, title: "Call the bank", detail: `${name}. The statement does not say whether this left. Ask the bank which it was.`, tone: "alert" as const };
      }
      return { id: line.id, date: line.date, amount: line.amount, title: "Call the bank", detail: `${name}. This debit is not tied to one bill. Ask the bank to stop it or recall it.`, tone: "alert" as const };
    });
}

export function dueOut(ledger: Ledger) {
  return dueRows(listedPayments(), ledger, ledger.bankLines, ledger.exits, ledger.passes, listedVendors(), todayStamp(), ledger.currency);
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
    ...cashLines(ledger),
    `Confirmed extra against a proven unit price: ${nairaFull(above)}. A larger total with no quantity is not included.`,
    threats.length === 0 ? "No open hard stop." : `Top threats: ${threats.map((row) => `${row.id} ${row.title}`).join("; ")}.`,
    ...growthLines(ledger),
    ledger.freezeNote === "unknown" ? "The payment freeze could not be checked. Oasward will not release payments until it can be." : ledger.freezeNote === "mismatch" ? "The two payment freezes disagree. Oasward treats payments as frozen until the owner chooses." : ledger.frozen ? "The payment freeze is on." : "The payment freeze is off.",
    "This page is the book on this device. It works with no signal. It does not move money.",
  ];
}

function cashLines(ledger: Ledger): string[] {
  const cash = cashPicture(ledger);
  if (!cash.brought) {
    return ["No bank statement has been brought in. Refused money above is not cash that stayed in the account. Centre can write the file you hand the bank."];
  }
  return [
    `Left with no bill of that amount and account: ${nairaFull(cash.leftWithoutBookNaira)}.`,
    `Left with no account this book knows: ${nairaFull(cash.untiedNaira)}.`,
    `Left and not tied to one bill: ${nairaFull(cash.unresolvedNaira)}.`,
    `A line that does not say whether it left: ${nairaFull(cash.openNaira)}.`,
    `The amount fits a bill, and the reference is not that bill: ${nairaFull(cash.besideNaira)}.`,
    `Left although this book had not released it: ${nairaFull(cash.leftAfterNoNaira)}.`,
    `Released here and seen on the statement: ${nairaFull(cash.seenNaira)}.`,
    `Released here and not on the statement yet: ${nairaFull(cash.releasedNotSeenNaira)}. This is not yet a loss. It is not proof the money is still there.`,
    cash.proved ? "Each balance follows the line above it." : "This paste has no running balance. A line that was left out would not show.",
  ].filter((line) => line.length > 0);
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
