// The support report. It lets Oasward help a customer without reading anything of theirs.
// Every field is a count, a yes/no, or a fixed word. No names, amounts, bill numbers, notes, phone numbers or codes.
// A guard checks this before the report leaves the server, so a future change cannot slip content in by accident.
import { coreEnabled, coreHealth } from "./core.server";
import { accountSealing } from "./accounts.server";
import { doorPeople, readCompany, readGroup, readLedger, recordStatus, RECORD_FILES } from "./door.server";
import { mirrorOn } from "./shadow.server";

export type Report = Record<string, unknown>;

// Lowercase words, digits and a few separators, or a UTC time. Nothing with a capital letter or a space gets through.
const SAFE_WORD = /^(?:[a-z0-9_.:+-]{1,40}|\d{4}-\d{2}-\d{2}T[0-9:.]+Z)$/;

/** Throws if any value in the report could carry customer content. */
export function assertContentFree(value: unknown, where = "report"): void {
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${where}: not a finite number`);
    return;
  }
  if (typeof value === "string") {
    // Five or more digits in a row look like a phone number, an account or an amount. The build id is split so it never does.
    if (!SAFE_WORD.test(value) || /\d{5,}/.test(value)) throw new Error(`${where}: a value is not a plain word`);
    return;
  }
  if (Array.isArray(value)) return value.forEach((item, i) => assertContentFree(item, `${where}[${i}]`));
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (!/^[a-z][A-Za-z0-9]{0,30}$/.test(key)) throw new Error(`${where}: a field name is not plain`);
      assertContentFree(item, `${where}.${key}`);
    }
    return;
  }
  throw new Error(`${where}: unsupported value`);
}

async function counted<T>(job: () => Promise<T>, make: (value: T) => unknown): Promise<unknown> {
  try {
    return make(await job());
  } catch {
    return "error";
  }
}

export async function supportReport(person: { id: string }): Promise<Report> {
  const records: Record<string, string> = {};
  for (const [name, file] of Object.entries(RECORD_FILES)) records[name] = (await recordStatus(file)).replace(/ /g, "-");
  const report: Report = {
    made: new Date().toISOString(),
    build: ((sha) => (sha.length >= 7 ? `${sha.slice(0, 3)}-${sha.slice(3, 7)}` : "local"))((process.env.VERCEL_GIT_COMMIT_SHA ?? "").toLowerCase()),
    store: process.env.MAVREN_STORE === "supabase" ? "supabase" : "file",
    faceCheck: process.env.MAVREN_DEVICE_CHECK === "relaxed" ? "relaxed" : "strict",
    companyKeys: process.env.MAVREN_COMPANY_KEYS === "on" ? "on" : "off",
    // "on" when new bank account numbers are sealed before they reach the database.
    accountSealing: accountSealing(),
    // True only when an old key that could still open records is set. A retired placeholder does not count.
    oldKeyStillSet: (process.env.MAVREN_DATA_KEY_PREVIOUS ?? "").split(",").some((text) => Buffer.from(text.trim(), "base64url").length === 32),
    records,
    counts: {
      people: await counted(() => doorPeople(), (list) => list.length),
      companies: await counted(() => readGroup(), (g) => g.companies.length + 1),
      payments: await counted(() => readCompany(person.id), (c) => c.payments.length),
      vendors: await counted(() => readCompany(person.id), (c) => c.vendors.length),
      released: await counted(() => readLedger(), (l) => Object.keys(l.released ?? {}).length),
      rejected: await counted(() => readLedger(), (l) => Object.keys(l.rejected ?? {}).length),
    },
    core: coreEnabled() ? await counted(() => coreHealth(), (h) => ({ mode: "on", app: h.app.replace(/^oasward_/, ""), auth: h.auth.replace(/^oasward_/, "") })) : { mode: "off" },
    mirror: mirrorOn() ? "on" : "off",
  };
  assertContentFree(report);
  return report;
}
