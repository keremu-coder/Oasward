import type { BankLine } from "./bank";

// A screen of one bank statement, run in the browser. It needs no sign-in, no integration and no supplier list, and it stores nothing.
// A finding is a reason to look, not a finding of theft. Every rule here is simple on purpose so the reader can check it by hand.

export type ScreenKind = "duplicate" | "split" | "near_limit" | "one_off_large" | "round_one_off" | "weekend_large" | "concentration";

export type ScreenFinding = {
  kind: ScreenKind;
  title: string;
  detail: string;
  /** Every statement line this finding points at. */
  lineIds: string[];
  /** The lines whose money is counted as "worth a look". Soft findings count none. */
  exposed: string[];
  naira: number;
};

export type ScreenReport = {
  lines: number;
  outLines: number;
  outNaira: number;
  skippedOtherCurrency: number;
  from: string;
  to: string;
  findings: ScreenFinding[];
  worthALookNaira: number;
  worthALookLines: number;
};

export type ScreenOptions = {
  /** The most one person can approve alone, in whole naira. Without it the limit rules stay off. */
  limit?: number;
};

const DAY = 86_400_000;
const DUPLICATE_DAYS = 7;
const SPLIT_DAYS = 3;
const NEAR_LIMIT_FROM = 0.9;
const ONE_OFF_TIMES_MEDIAN = 5;
const WEEKEND_TIMES_MEDIAN = 3;
const ROUND_STEP = 500_000;
const ROUND_FLOOR = 1_000_000;
const CONCENTRATION_SHARE = 0.4;
const CONCENTRATION_MIN_PAYMENTS = 3;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

function weekdayOf(iso: string): number {
  return new Date(dayNumber(iso) * DAY).getUTCDay();
}

/** Who was paid. The account number when the statement has one, else the narration with spaces and case flattened. */
function payee(line: BankLine): string {
  if (line.account) return `acct:${line.account}`;
  const text = line.narration.toLowerCase().replace(/\s+/g, " ").trim();
  return text ? `name:${text}` : "";
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.floor((sorted[mid - 1] + sorted[mid]) / 2);
}

function naira(value: number): string {
  return `₦${value.toLocaleString("en-NG")}`;
}

function label(line: BankLine): string {
  return line.narration.trim() || (line.account ? `account ${line.account}` : "an unnamed payee");
}

export function screenStatement(all: BankLine[], options: ScreenOptions = {}): ScreenReport {
  const naira_ = all.filter((line) => !line.currency || line.currency === "NGN");
  const skipped = all.length - naira_.length;
  const ordered = [...naira_].sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  const outs = ordered.filter((line) => line.direction === "out");
  const outTotal = outs.reduce((sum, line) => sum + line.amount, 0);
  const findings: ScreenFinding[] = [];

  const byPayee = new Map<string, BankLine[]>();
  for (const line of outs) {
    const key = payee(line);
    if (!key) continue;
    byPayee.set(key, [...(byPayee.get(key) ?? []), line]);
  }

  // 1. The same payee paid the same amount twice within a week.
  for (const [, group] of byPayee) {
    const byAmount = new Map<number, BankLine[]>();
    for (const line of group) byAmount.set(line.amount, [...(byAmount.get(line.amount) ?? []), line]);
    for (const [amount, same] of byAmount) {
      let run: BankLine[] = [];
      const closeRun = () => {
        if (run.length >= 2) {
          const later = run.slice(1);
          findings.push({
            kind: "duplicate",
            title: `Paid ${naira(amount)} ${run.length} times in a week`,
            detail: `${label(run[0])} received ${naira(amount)} on ${run.map((l) => l.date).join(", ")}. A bill paid twice looks exactly like this. So can a real repeat order.`,
            lineIds: run.map((l) => l.id),
            exposed: later.map((l) => l.id),
            naira: later.reduce((sum, l) => sum + l.amount, 0),
          });
        }
        run = [];
      };
      for (const line of same) {
        if (run.length && dayNumber(line.date) - dayNumber(run[run.length - 1].date) > DUPLICATE_DAYS) closeRun();
        run.push(line);
      }
      closeRun();
    }
  }

  const limit = options.limit && options.limit > 0 ? Math.floor(options.limit) : 0;
  if (limit) {
    for (const [, group] of byPayee) {
      // 2. Several payments to one payee in three days, each under the limit, together over it.
      const small = group.filter((line) => line.amount < limit);
      const foundSplits: Set<string>[] = [];
      for (let start = 0; start < small.length; start += 1) {
        const window = small.filter((line) => {
          const gap = dayNumber(line.date) - dayNumber(small[start].date);
          return gap >= 0 && gap <= SPLIT_DAYS;
        });
        const total = window.reduce((sum, line) => sum + line.amount, 0);
        const ids = new Set(window.map((l) => l.id));
        const inside = foundSplits.some((found) => [...ids].every((id) => found.has(id)));
        if (window.length >= 2 && total >= limit && !inside) {
          foundSplits.push(ids);
          findings.push({
            kind: "split",
            title: `${window.length} payments under the limit that together pass it`,
            detail: `${label(window[0])} received ${window.map((l) => naira(l.amount)).join(" + ")} within ${SPLIT_DAYS} days: ${naira(total)} against a ${naira(limit)} limit.`,
            lineIds: window.map((l) => l.id),
            exposed: window.map((l) => l.id),
            naira: total,
          });
        }
      }
      // 3. More than one payment sitting just under the limit.
      const near = group.filter((line) => line.amount < limit && line.amount >= Math.floor(limit * NEAR_LIMIT_FROM));
      if (near.length >= 2) {
        findings.push({
          kind: "near_limit",
          title: `${near.length} payments just under the limit`,
          detail: `${label(near[0])} received ${near.length} payments between ${naira(Math.floor(limit * NEAR_LIMIT_FROM))} and ${naira(limit - 1)}. One person stopping short of the limit more than once is a reason to ask.`,
          lineIds: near.map((l) => l.id),
          exposed: near.map((l) => l.id),
          naira: near.reduce((sum, l) => sum + l.amount, 0),
        });
      }
    }
  }

  const middle = median(outs.map((line) => line.amount));
  const taken = new Set<string>();
  for (const [, group] of byPayee) {
    if (group.length !== 1) continue;
    const line = group[0];
    // 4. One large payment to someone paid nowhere else on this statement.
    if (middle > 0 && line.amount >= middle * ONE_OFF_TIMES_MEDIAN) {
      taken.add(line.id);
      findings.push({
        kind: "one_off_large",
        title: `${naira(line.amount)} to a payee seen once`,
        detail: `${label(line)} was paid ${naira(line.amount)} on ${line.date}. That is at least ${ONE_OFF_TIMES_MEDIAN} times the middle payment on this statement (${naira(middle)}), to someone paid nowhere else here.`,
        lineIds: [line.id],
        exposed: [line.id],
        naira: line.amount,
      });
    }
  }
  for (const [, group] of byPayee) {
    if (group.length !== 1) continue;
    const line = group[0];
    // 5. A round sum to someone seen once.
    if (!taken.has(line.id) && line.amount >= ROUND_FLOOR && line.amount % ROUND_STEP === 0) {
      findings.push({
        kind: "round_one_off",
        title: `Round ${naira(line.amount)} to a payee seen once`,
        detail: `${label(line)} was paid exactly ${naira(line.amount)} on ${line.date}. Real invoices are seldom this round.`,
        lineIds: [line.id],
        exposed: [line.id],
        naira: line.amount,
      });
    }
  }

  // 6. Large money out on a Saturday or Sunday.
  const weekend = outs.filter((line) => {
    const day = weekdayOf(line.date);
    return (day === 0 || day === 6) && middle > 0 && line.amount >= middle * WEEKEND_TIMES_MEDIAN;
  });
  if (weekend.length > 0) {
    findings.push({
      kind: "weekend_large",
      title: `${weekend.length} large payment${weekend.length === 1 ? "" : "s"} on a weekend`,
      detail: `Money moved on ${[...new Set(weekend.map((l) => l.date))].join(", ")}, when nobody is usually at work to see it. Transfers do run at weekends, so this is only a reason to check who sent them.`,
      lineIds: weekend.map((l) => l.id),
      exposed: weekend.map((l) => l.id),
      naira: weekend.reduce((sum, l) => sum + l.amount, 0),
    });
  }

  // 7. One payee takes a large share of everything that went out. Informational: it counts for nothing in the total.
  for (const [, group] of byPayee) {
    const total = group.reduce((sum, line) => sum + line.amount, 0);
    if (group.length >= CONCENTRATION_MIN_PAYMENTS && outTotal > 0 && total / outTotal >= CONCENTRATION_SHARE) {
      findings.push({
        kind: "concentration",
        title: `One payee took ${Math.round((total / outTotal) * 100)}% of the money out`,
        detail: `${label(group[0])} received ${group.length} payments, ${naira(total)} of ${naira(outTotal)}. A large regular supplier looks the same. Ask whether it is meant to be.`,
        lineIds: group.map((l) => l.id),
        exposed: [],
        naira: 0,
      });
    }
  }

  const amounts = new Map(ordered.map((line) => [line.id, line.amount]));
  const counted = new Set(findings.flatMap((finding) => finding.exposed));
  let worth = 0;
  for (const id of counted) worth += amounts.get(id) ?? 0;
  findings.sort((a, b) => b.naira - a.naira);
  return {
    lines: all.length,
    outLines: outs.length,
    outNaira: outTotal,
    skippedOtherCurrency: skipped,
    from: ordered[0]?.date ?? "",
    to: ordered[ordered.length - 1]?.date ?? "",
    findings,
    worthALookNaira: worth,
    worthALookLines: counted.size,
  };
}
