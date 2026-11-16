import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { BRAND } from "@/lib/brand";
import { readFileSync, writeFileSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { authorChange, bindCompany, companyLedger, initialLedger, todayStamp, type Ledger, type Payment, type Role, type Vendor } from "./ledger";
import { sealTrail, trailBroken } from "./chain";
import { codeOk, codeProblem, hashSecretCode, isHashed } from "./codehash";
import { exclusive } from "./exclusive";
import { store } from "./store";
import { afterMiss, tooMany, waitMs, type Strikes } from "./guard";
import { checkSecret, checkSetupKey } from "./secret";
import { hashCode, randomSecret, spareCode, totpMatches, codeMatches } from "./totp";
import { lockBox, newDataKey, openBox } from "./vault";

const SEAT = "mavren-seat";
const SEAT_SECONDS = 7 * 24 * 60 * 60;
const WAIT = "mavren-wait";
const AWAY = "mavren-away";
const FILE = path.join(process.cwd(), "data", "ledger.json");
const FACTORS = path.join(process.cwd(), "data", "factors.json");
const CODES = path.join(process.cwd(), "data", "codes.json");
const KEYS = path.join(process.cwd(), "data", "keys.json");
const STRIKES = path.join(process.cwd(), "data", "strikes.json");
const COMPANY = path.join(process.cwd(), "data", "company.json");
const GROUP = path.join(process.cwd(), "data", "group.json");
const DATA_KEY = process.env.MAVREN_DATA_KEY_FILE || path.join(process.cwd(), ".mavren-key");
const SESSION_FILE = path.join(process.cwd(), ".mavren-session");

let sessionKey: string | null = null;

/**
 * Signs and checks sign-in cookies. In production the secret must come from MAVREN_SESSION_SECRET,
 * and a missing or weak one stops the app rather than falling back to anything.
 * Only outside production, a random secret is made once and kept in a local file that git ignores.
 */
function sessionSecret(): string {
  if (sessionKey) return sessionKey;
  const fromEnv = process.env.MAVREN_SESSION_SECRET;
  if (fromEnv !== undefined && fromEnv !== "") {
    sessionKey = checkSecret(fromEnv);
    return sessionKey;
  }
  if (process.env.NODE_ENV === "production") return checkSecret(undefined);
  try {
    sessionKey = checkSecret(readFileSync(SESSION_FILE, "utf8"));
    return sessionKey;
  } catch {
    const made = randomBytes(32).toString("base64url");
    writeFileSync(SESSION_FILE, made, { mode: 0o600 });
    sessionKey = made;
    return made;
  }
}

export const DOOR: { id: string; name: string; role: Role }[] = [
  { id: "owner", name: "The owner", role: "chairman" },
  { id: "amaka", name: "Amaka Briggs", role: "finance" },
  { id: "chinedu", name: "Chinedu Okoro", role: "procurement" },
  { id: "tunde", name: "Tunde Bakare", role: "site" },
  { id: "ibrahim", name: "Ibrahim Musa", role: "counter" },
  { id: "fatima", name: "Fatima Lawal", role: "counter" },
  { id: "witness", name: "A witness", role: "witness" },
];

type Factor = { secret: string; backup: string[] };
type Wait =
  | { id: string; exp: number; kind: "factor" }
  | { id: string; exp: number; kind: "setup"; secret: string; backup: string[] }
  | { id: string; exp: number; kind: "face"; challenge?: string }
  | { id: string; exp: number; kind: "face-setup"; challenge?: string }
  | { id: string; exp: number; kind: "recover"; challenge?: string };

export async function signIn(id: string, code: string): Promise<{ id: string; name: string; role: Role } | null> {
  const person = DOOR.find((item) => item.id === id);
  if (!person) return null;
  const codes = await readCodes();
  if (!codeOk(codes[id], code)) return null;
  if (!isHashed(codes[id])) await saveCode(id, code);
  const company = await readCompany();
  return { id: person.id, name: company.seats[person.id] || person.name, role: person.role };
}

function sealBody(prefix: string, payload: unknown, ms: number): string {
  const body = Buffer.from(JSON.stringify({ ...(payload as object), exp: Date.now() + ms })).toString("base64url");
  const sig = createHmac("sha256", sessionSecret()).update(`${prefix}.${body}`).digest("base64url");
  return `${body}.${sig}`;
}

function openBody<T>(prefix: string, token: string | null): (T & { exp: number }) | null {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = createHmac("sha256", sessionSecret()).update(`${prefix}.${body}`).digest("base64url");
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString()) as T & { exp: number };
    if (typeof parsed.exp !== "number" || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function seal(personId: string): string {
  return sealBody("seat", { id: personId }, SEAT_SECONDS * 1000);
}

export function openSeal(token: string | null): { id: string; name: string; role: Role } | null {
  const parsed = openBody<{ id: string }>("seat", token);
  if (!parsed) return null;
  const person = DOOR.find((item) => item.id === parsed.id);
  if (!person) return null;
  return { id: person.id, name: person.name, role: person.role };
}

function personFrom(id: string) {
  const person = DOOR.find((item) => item.id === id);
  if (!person) return null;
  return { id: person.id, name: person.name, role: person.role };
}

export function readCookie(request: Request, name = SEAT): string | null {
  const raw = request.headers.get("cookie") ?? "";
  const hit = raw.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

function cookieTail(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `HttpOnly; Path=/; SameSite=Strict${secure}`;
}

export function setCookie(token: string): string {
  return `${SEAT}=${encodeURIComponent(token)}; ${cookieTail()}; Max-Age=${SEAT_SECONDS}`;
}

export function clearCookie(): string {
  return `${SEAT}=; ${cookieTail()}; Max-Age=0`;
}

function waitCookie(token: string): string {
  return `${WAIT}=${encodeURIComponent(token)}; ${cookieTail()}; Max-Age=600`;
}

function clearWait(): string {
  return `${WAIT}=; ${cookieTail()}; Max-Age=0`;
}

export function readWait(request: Request): string | null {
  return readCookie(request, WAIT);
}

export function clearedCookies(): string[] {
  return [clearCookie(), clearWait(), `${AWAY}=; ${cookieTail()}; Max-Age=0`];
}

async function dataKey(): Promise<Buffer> {
  const fromEnv = process.env.MAVREN_DATA_KEY;
  if (fromEnv) {
    const key = Buffer.from(fromEnv, "base64url");
    if (key.length !== 32) throw new Error("The record key does not open this file. Nothing was replaced.");
    return key;
  }
  if (process.env.MAVREN_STORE === "supabase") {
    throw new Error("The record key is not set. Set MAVREN_DATA_KEY on the server. Nothing was opened.");
  }
  try {
    const key = await readFile(DATA_KEY);
    if (key.length !== 32) throw new Error("The record key does not open this file. Nothing was replaced.");
    return key;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("The record key")) throw error;
  }
  for (const file of [FILE, FACTORS, CODES, KEYS, STRIKES]) {
    try {
      const raw = await store().get(file);
      if (raw?.startsWith("v1.")) throw new Error("The record key is missing. Nothing was opened.");
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("The record key")) throw error;
    }
  }
  const key = newDataKey();
  await mkdir(path.dirname(DATA_KEY), { recursive: true });
  await writeFile(DATA_KEY, key, { mode: 0o600 });
  return key;
}

export function assertSealed(raw: string): void {
  if (raw.startsWith("v1.")) return;
  if (process.env.NODE_ENV === "production") throw new Error("The record is not sealed. Nothing was opened.");
}

async function readSealed<T>(file: string, fallback: T): Promise<T> {
  const raw = await store().get(file);
  if (raw === null) return fallback;
  assertSealed(raw);
  if (!raw.startsWith("v1.")) return JSON.parse(raw) as T;
  const plain = openBox(raw, await dataKey());
  if (!plain) throw new Error("The record key does not open this file. Nothing was replaced.");
  return JSON.parse(plain) as T;
}

async function writeSealed(file: string, value: unknown): Promise<void> {
  await store().put(file, lockBox(JSON.stringify(value), await dataKey()));
}

export type CompanyBook = {
  name: string;
  seats: Record<string, string>;
  vendors: Vendor[];
  payments: Payment[];
  live: boolean;
};

export function emptyCompany(): CompanyBook {
  return { name: "Bonny Reach Energy", seats: {}, vendors: [], payments: [], live: false };
}

function asCompany(value: unknown): CompanyBook {
  const base = emptyCompany();
  if (!value || typeof value !== "object") return base;
  const raw = value as Partial<CompanyBook>;
  const seats: Record<string, string> = {};
  if (raw.seats && typeof raw.seats === "object") {
    for (const person of DOOR) {
      const name = raw.seats[person.id];
      if (typeof name === "string" && name.trim()) seats[person.id] = name.trim().slice(0, 60);
    }
  }
  return {
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : base.name,
    seats,
    vendors: Array.isArray(raw.vendors) ? raw.vendors : [],
    payments: Array.isArray(raw.payments) ? raw.payments : [],
    live: raw.live === true,
  };
}

export type GroupFile = { open: string; companies: { id: string; name: string }[] };

function bookPath(id: string): string | null {
  if (!/^co-[a-f0-9]{8}$/.test(id)) return null;
  return path.join(process.cwd(), "data", `book-${id}.json`);
}

export async function readGroup(): Promise<GroupFile> {
  const raw = await readSealed<Partial<GroupFile> | null>(GROUP, null);
  const companies = Array.isArray(raw?.companies)
    ? raw.companies
        .filter((item) => item && typeof item.id === "string" && bookPath(item.id) && typeof item.name === "string" && item.name.trim())
        .map((item) => ({ id: item.id, name: item.name.trim().slice(0, 80) }))
        .slice(0, 40)
    : [];
  const open = raw?.open && (raw.open === "home" || companies.some((item) => item.id === raw.open)) ? raw.open : "home";
  return { open, companies };
}

export type GroupRow = { id: string; name: string; open: boolean; live: boolean; bills: number; waiting: number; sealed: string[] };

function brief(id: string, name: string, open: boolean, company: CompanyBook, ledger: Ledger): GroupRow {
  const payments = company.payments ?? [];
  const waiting = payments.filter((payment) => ledger.released[payment.id] && !ledger.rejected[payment.id] && !ledger.paid?.[payment.id]).length;
  const sealed = new Set<string>(Object.keys(ledger.seals ?? {}));
  if (ledger.issued) sealed.add(ledger.issued.currency);
  return { id, name, open, live: company.live === true, bills: payments.length, waiting, sealed: [...sealed] };
}

async function quietHome(): Promise<{ company: CompanyBook; ledger: Ledger }> {
  const raw = await store().get(COMPANY);
  let company = emptyCompany();
  if (raw !== null) {
    assertSealed(raw);
    if (!raw.startsWith("v1.")) company = asCompany(JSON.parse(raw));
    else {
      const plain = openBox(raw, await dataKey());
      if (!plain) throw new Error("The record key does not open this file. Nothing was replaced.");
      company = asCompany(JSON.parse(plain));
    }
  }
  const parsed = await readSealed<Ledger | null>(FILE, null);
  if (!parsed || !parsed.released || !parsed.kin) return { company, ledger: initialLedger() };
  if (trailBroken(parsed.audit ?? [])) throw new Error("The record was changed outside the book. Nothing was replaced.");
  return { company, ledger: parsed };
}

export async function groupBrief(): Promise<GroupRow[]> {
  const group = await readGroup();
  const home = await quietHome();
  const rows: GroupRow[] = [brief("home", home.company.name, group.open === "home", home.company, home.ledger)];
  for (const item of group.companies) {
    try {
      const packed = await readPacked(item.id);
      rows.push(brief(item.id, packed.company.name || item.name, group.open === item.id, packed.company, packed.ledger));
    } catch {
      rows.push({ id: item.id, name: item.name, open: group.open === item.id, live: false, bills: 0, waiting: 0, sealed: [] });
    }
  }
  return rows;
}

async function writeGroup(group: GroupFile): Promise<void> {
  await writeSealed(GROUP, group);
}

type Packed = { company: CompanyBook; ledger: Ledger };

async function readPacked(id: string): Promise<Packed> {
  const file = bookPath(id);
  if (!file) throw new Error("The record did not open. That company is not on this install.");
  const raw = await readSealed<Partial<Packed> | null>(file, null);
  if (!raw?.company || !raw.ledger || !raw.ledger.released || !raw.ledger.kin) {
    throw new Error("The record did not open. That company's book is missing.");
  }
  if (trailBroken(raw.ledger.audit ?? [])) throw new Error("The record was changed outside the book. Nothing was replaced.");
  return { company: asCompany(raw.company), ledger: raw.ledger };
}

async function savePacked(id: string, patch: Partial<Packed>): Promise<void> {
  const file = bookPath(id);
  if (!file) throw new Error("The record did not open. That company is not on this install.");
  await exclusive(`book:${id}`, async () => {
    const current = await readPacked(id);
    await writeSealed(file, { company: patch.company ?? current.company, ledger: patch.ledger ?? current.ledger });
  });
}

export async function addCompany(name: string): Promise<{ ok: true } | { error: string }> {
  const cleanName = name.trim().slice(0, 80);
  if (cleanName.length < 2) return { error: "Write the company's name." };
  if (cleanName === "Bonny Reach Energy") return { error: "That is the practice name. Write the real company." };
  const id = `co-${randomBytes(4).toString("hex")}`;
  const file = bookPath(id);
  if (!file) return { error: "That company was not added." };
  try {
    await exclusive("ledger", async () => {
      await exclusive("group", async () => {
        const group = await readGroup();
        if (group.companies.length >= 40) throw new Error("This install holds 40 companies. Another one was not added.");
        const ledger = companyLedger(cleanName, 50_000_000, "trade");
        ledger.audit = sealTrail(ledger.audit);
        await writeSealed(file, { company: { name: cleanName, seats: {}, vendors: [], payments: [], live: true }, ledger });
        group.companies.push({ id, name: cleanName });
        group.open = id;
        await writeGroup(group);
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "That company was not added.";
    return { error: message };
  }
  return { ok: true };
}

export async function openCompany(id: string): Promise<{ ok: true } | { error: string }> {
  try {
    await exclusive("ledger", async () => {
      await exclusive("group", async () => {
        const group = await readGroup();
        if (id !== "home" && !group.companies.some((item) => item.id === id)) {
          throw new Error("That company is not on this install.");
        }
        group.open = id === "home" ? "home" : id;
        await writeGroup(group);
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "That company did not open.";
    return { error: message };
  }
  return { ok: true };
}

export async function readCompany(): Promise<CompanyBook> {
  const group = await readGroup();
  if (group.open === "home") return readHomeCompany();
  const packed = await readPacked(group.open);
  return opened(packed.company);
}

async function readHomeCompany(): Promise<CompanyBook> {
  const raw = await store().get(COMPANY);
  if (raw === null) return opened(emptyCompany());
  assertSealed(raw);
  if (!raw.startsWith("v1.")) return opened(asCompany(JSON.parse(raw)));
  const plain = openBox(raw, await dataKey());
  if (!plain) throw new Error("The record key does not open this file. Nothing was replaced.");
  return opened(asCompany(JSON.parse(plain)));
}

function opened(book: CompanyBook): CompanyBook {
  bindCompany(book);
  return book;
}

export async function writeCompany(book: CompanyBook): Promise<void> {
  const group = await readGroup();
  if (group.open === "home") {
    await writeSealed(COMPANY, book);
    bindCompany(book);
    return;
  }
  await savePacked(group.open, { company: book });
  bindCompany(book);
}

/** Strict (default): the device must check a face or fingerprint. Set MAVREN_DEVICE_CHECK=relaxed for older phones that cannot. */
function strictDevice(): boolean {
  return process.env.MAVREN_DEVICE_CHECK !== "relaxed";
}

export async function doorState() {
  const codes = await readCodes();
  const company = await readCompany();
  return {
    people: DOOR.map((person) => ({ id: person.id, name: company.seats[person.id] || person.name, hasCode: Boolean(codes[person.id]), role: person.role })),
    needsOwnerCode: !codes.owner,
    company: { name: company.name, seats: company.seats, ownBills: company.payments.length, live: company.live },
  };
}

async function readFactors(): Promise<Record<string, Factor>> {
  return readSealed(FACTORS, {} as Record<string, Factor>);
}

async function writeFactors(factors: Record<string, Factor>): Promise<void> {
  await writeSealed(FACTORS, factors);
}

type StrikeBook = Record<string, Strikes>;

async function lockedFor(step: string, id: string): Promise<number> {
  const book = await readSealed<StrikeBook>(STRIKES, {});
  return waitMs(book[`${step}:${id}`], Date.now());
}

async function missed(step: string, id: string): Promise<void> {
  await exclusive("strikes", async () => {
    const book = await readSealed<StrikeBook>(STRIKES, {});
    book[`${step}:${id}`] = afterMiss(book[`${step}:${id}`], Date.now());
    await writeSealed(STRIKES, book);
  });
}

async function forgiven(step: string, id: string): Promise<void> {
  await exclusive("strikes", async () => {
    const book = await readSealed<StrikeBook>(STRIKES, {});
    if (!(`${step}:${id}` in book)) return;
    delete book[`${step}:${id}`];
    await writeSealed(STRIKES, book);
  });
}

type Begun =
  | { error: string; locked?: boolean }
  | { step: "setup" | "factor"; secret?: string; backups?: string[]; cookie: string }
  | { step: "in"; person: { id: string; name: string; role: Role }; cookies: string[] };

/** One attempt at a time per person, so many guesses sent together cannot all be checked before the first miss is counted. */
export function beginSignIn(id: string, code: string): Promise<Begun> {
  return exclusive(`attempt:code:${id}`, () => beginSignInNow(id, code));
}

async function beginSignInNow(id: string, code: string): Promise<Begun> {
  const known = DOOR.some((item) => item.id === id);
  if (known) {
    const left = await lockedFor("code", id);
    if (left > 0) return { error: tooMany(left), locked: true };
  }
  const codes = await readCodes();
  if (!codes[id]) {
    if (known) await missed("code", id);
    return { error: "The owner has not given you a code." };
  }
  const person = await signIn(id, code);
  if (!person) {
    if (known) await missed("code", id);
    return { error: "That code does not match that person." };
  }
  await forgiven("code", id);
  // A gate counter signs in with a personal code only, so no phone is needed. They can file counts and nothing else.
  if (person.role === "counter") return { step: "in", person, cookies: [setCookie(seal(person.id)), clearWait()] };
  const factors = await readFactors();
  const factor = factors[person.id];
  if (!factor) {
    const secret = randomSecret();
    const backups = Array.from({ length: 8 }, () => spareCode());
    const token = sealBody("wait", { id: person.id, kind: "setup", secret, backup: backups.map(hashCode) }, 10 * 60 * 1000);
    return { step: "setup", secret, backups, cookie: waitCookie(token) };
  }
  const token = sealBody("wait", { id: person.id, kind: "factor" }, 10 * 60 * 1000);
  return { step: "factor", cookie: waitCookie(token) };
}

export function claimOwner(code: string, setupKey: string): Promise<{ error: string; locked?: boolean } | { step: "setup" | "factor"; secret?: string; backups?: string[]; cookie: string }> {
  return exclusive("attempt:claim", () => claimOwnerNow(code, setupKey));
}

async function claimOwnerNow(code: string, setupKey: string): Promise<{ error: string; locked?: boolean } | { step: "setup" | "factor"; secret?: string; backups?: string[]; cookie: string }> {
  if ((await readCodes()).owner) return { error: "The owner already has a code." };
  const left = await lockedFor("claim", "owner");
  if (left > 0) return { error: tooMany(left), locked: true };
  const refused = checkSetupKey(process.env.MAVREN_SETUP_TOKEN, setupKey, process.env.NODE_ENV === "production");
  if (refused) {
    if (process.env.MAVREN_SETUP_TOKEN) await missed("claim", "owner");
    return { error: refused };
  }
  const weak = codeProblem("owner", code);
  if (weak) return { error: weak };
  await forgiven("claim", "owner");
  await saveCode("owner", code.trim());
  await recordInAudit("The owner seat was claimed and its code chosen.");
  const next = await beginSignIn("owner", code.trim());
  if ("error" in next) return next;
  if (next.step === "in") return { error: "The owner seat needs the phone and the house device." };
  return next;
}

export async function giveCode(request: Request, id: string, code: string): Promise<{ error: string } | { ok: true }> {
  const person = openSeal(readCookie(request));
  if (!person || person.role !== "chairman") return { error: "Only the owner can give a code." };
  const target = DOOR.find((item) => item.id === id);
  if (!target) return { error: "That person is not on the door." };
  const weak = codeProblem(id === "owner" ? "owner" : "other", code);
  if (weak) return { error: weak };
  await saveCode(id, code.trim());
  await recordInAudit(`A new code was set for ${target.name}.`);
  return { ok: true };
}

/**
 * Removes the signed-in person's own sign-in. The code, the phone key, the house device
 * and the name on that chair go. The payment record stays, so a decision cannot disappear.
 * Only the owner can also clear the company names and bills they typed.
 */
export async function eraseAccount(
  request: Request,
  word: string,
  book: boolean,
): Promise<{ error: string; status: number } | { ok: true; kept: string; cookies: string[] }> {
  const person = openSeal(readCookie(request));
  if (!person) return { error: "Sign in on this device, then delete the seat.", status: 401 };
  if (word.trim().toUpperCase() !== "DELETE") return { error: "Type DELETE to confirm.", status: 400 };
  if (book && person.role !== "chairman") return { error: "Only the owner can erase the company copy.", status: 403 };
  await exclusive(`erase:${person.id}`, async () => {
    const codes = await readCodes();
    if (codes[person.id]) {
      delete codes[person.id];
      await writeCodes(codes);
    }
    const factors = await readFactors();
    if (factors[person.id]) {
      delete factors[person.id];
      await writeFactors(factors);
    }
    const keys = await readKeys();
    const left = keys.filter((key) => key.person !== person.id);
    if (left.length !== keys.length) await writeKeys(left);
    const strikes = await readSealed<StrikeBook>(STRIKES, {});
    let changed = false;
    for (const key of Object.keys(strikes)) {
      if (key.endsWith(`:${person.id}`)) {
        delete strikes[key];
        changed = true;
      }
    }
    if (changed) await writeSealed(STRIKES, strikes);
    const company = await readCompany();
    if (book) {
      await writeCompany(emptyCompany());
    } else if (company.seats[person.id]) {
      const seats = { ...company.seats };
      delete seats[person.id];
      await writeCompany({ ...company, seats });
    }
  });
  try {
    await exclusive("ledger", async () => {
      const ledger = await readLedger();
      const at = todayStamp();
      const text = book
        ? "The owner deleted the owner seat and the company copy. Sign-in for that seat is gone. The record of decisions stays."
        : "A person deleted their own seat. The code, the phone key and the device for that seat are gone. The company's payment record stays.";
      const entry = { id: `door-${at}-${ledger.audit.length}`, at, actor: BRAND, text, tone: "alert" as const };
      await writeLedger({ ...ledger, audit: sealTrail([entry, ...ledger.audit]) });
    });
  } catch {
    // The seat is already gone. A book that will not open is not a reason to keep the code.
  }
  return {
    ok: true,
    kept: "Sign-in for this seat is gone. The payment record stays, because a decision cannot be wiped from this door.",
    cookies: clearedCookies(),
  };
}

/** Stores a code as a salted hash. Two saves at once cannot undo each other. */
async function saveCode(id: string, code: string): Promise<void> {
  const hashed = hashSecretCode(code);
  await exclusive("codes", async () => {
    const codes = await readCodes();
    codes[id] = hashed;
    await writeCodes(codes);
  });
}

/** Adds one line to the audit trail that the browser cannot edit. */
async function recordInAudit(text: string): Promise<void> {
  await exclusive("ledger", async () => {
    const ledger = await readLedger();
    const at = todayStamp();
    const entry = { id: `door-${at}-${ledger.audit.length}`, at, actor: "Chairman", text, tone: "ok" as const };
    await writeLedger({ ...ledger, audit: sealTrail([entry, ...ledger.audit]) });
  });
}

export async function finishSignIn(
  token: string | null,
  digits: string,
): Promise<{ error: string; locked?: boolean } | { person: { id: string; name: string; role: Role }; cookies: string[] } | { step: "face" | "face-setup"; cookies: string[] }> {
  const wait = openBody<Wait>("wait", token);
  if (!wait || (wait.kind !== "setup" && wait.kind !== "factor")) return { error: "Enter your code again, then the six numbers." };
  const person = personFrom(wait.id);
  if (!person) return { error: "That person is not on the door." };
  if (wait.kind === "setup") {
    const refused = await exclusive("factors", async (): Promise<{ error: string; locked?: boolean } | null> => {
      const left = await lockedFor("factor", person.id);
      if (left > 0) return { error: tooMany(left), locked: true };
      if (!totpMatches(wait.secret, digits)) {
        await missed("factor", person.id);
        return { error: "Those six numbers do not match the key. Wait for the next ones on your phone." };
      }
      await forgiven("factor", person.id);
      const factors = await readFactors();
      factors[person.id] = { secret: wait.secret, backup: wait.backup };
      await writeFactors(factors);
      return null;
    });
    if (refused) return refused;
  } else {
    const refused = await exclusive("factors", async (): Promise<{ error: string; locked?: boolean } | null> => {
      const factors = await readFactors();
      const factor = factors[person.id];
      if (!factor) return { error: "Set up the phone first." };
      const left = await lockedFor("factor", person.id);
      if (left > 0) return { error: tooMany(left), locked: true };
      if (!totpMatches(factor.secret, digits)) {
        const index = factor.backup.findIndex((hash) => codeMatches(hash, digits));
        if (index < 0) {
          await missed("factor", person.id);
          return { error: "Those numbers are wrong." };
        }
        factor.backup.splice(index, 1);
        factors[person.id] = factor;
        await writeFactors(factors);
      }
      await forgiven("factor", person.id);
      return null;
    });
    if (refused) return refused;
  }
  if (person.role === "chairman") {
    const keys = await readKeys();
    const step = keys.some((key) => key.person === person.id) ? "face" : "face-setup";
    const held = sealBody("wait", { id: person.id, kind: step }, 10 * 60 * 1000);
    return { step, cookies: [waitCookie(held)] };
  }
  return { person, cookies: [setCookie(seal(person.id)), clearWait()] };
}

async function readCodes(): Promise<Record<string, string>> {
  return readSealed(CODES, {} as Record<string, string>);
}

async function writeCodes(codes: Record<string, string>): Promise<void> {
  await writeSealed(CODES, codes);
}

type Passkey = { person: string; id: string; publicKey: string; counter: number; home: boolean; away?: boolean };

async function readKeys(): Promise<Passkey[]> {
  const parsed = await readSealed<Passkey[]>(KEYS, []);
  return Array.isArray(parsed) ? parsed : [];
}

async function writeKeys(keys: Passkey[]): Promise<void> {
  await writeSealed(KEYS, keys);
}

export function relyingParty(request: Request): { origin: string; rpID: string } {
  const pinned = (process.env.MAVREN_ORIGIN || "").trim();
  if (pinned) {
    const url = new URL(pinned);
    if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
      throw new Error("MAVREN_ORIGIN must start with https.");
    }
    return { origin: url.origin, rpID: url.hostname };
  }
  if (process.env.NODE_ENV === "production") throw new Error("MAVREN_ORIGIN is not set. Nothing was opened.");
  const url = new URL(request.url);
  return { origin: url.origin, rpID: url.hostname };
}

/** A browser on another site sends Origin or Sec-Fetch-Site. Same-origin calls do not. */
export function crossSite(request: Request): boolean {
  const site = (request.headers.get("sec-fetch-site") || "").toLowerCase();
  if (site === "cross-site" || site === "same-site") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return origin !== relyingParty(request).origin;
  } catch {
    return true;
  }
}

export function refuseCrossSite(request: Request): Response | null {
  if (!crossSite(request)) return null;
  return Response.json({ error: `Open ${BRAND} on its own address.` }, { status: 403 });
}

function toBytes(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

export async function faceOptions(request: Request): Promise<{ error: string } | { step: "face" | "face-setup"; options: unknown; cookie: string; canSkip: boolean }> {
  const wait = openBody<Wait>("wait", readWait(request));
  if (!wait || (wait.kind !== "face" && wait.kind !== "face-setup")) return { error: "The six numbers come first." };
  const { rpID } = relyingParty(request);
  if (wait.kind === "face-setup") {
    const options = await generateRegistrationOptions({
      rpName: BRAND,
      rpID,
      userName: "owner",
      userDisplayName: "The owner",
      userID: new TextEncoder().encode("owner"),
      attestationType: "none",
      authenticatorSelection: { userVerification: strictDevice() ? "required" : "preferred", residentKey: "preferred" },
    });
    const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "face-setup", challenge: options.challenge }, 10 * 60 * 1000));
    return { step: "face-setup", options, cookie, canSkip: !strictDevice() };
  }
  const keys = (await readKeys()).filter((key) => key.person === "owner");
  if (!keys.length) return { error: "This device has not learned your face or fingerprint." };
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: strictDevice() ? "required" : "preferred",
    allowCredentials: keys.map((key) => ({ id: key.id })),
  });
  const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "face", challenge: options.challenge }, 10 * 60 * 1000));
  return { step: "face", options, cookie, canSkip: false };
}

export async function faceCheck(
  request: Request,
  response: RegistrationResponseJSON | AuthenticationResponseJSON,
  home: boolean,
  skip = false,
): Promise<{ error: string } | { person: { id: string; name: string; role: Role }; cookies: string[] }> {
  const wait = openBody<Wait>("wait", readWait(request));
  if (!wait || (wait.kind !== "face" && wait.kind !== "face-setup") || !wait.challenge) return { error: "Start the face check again." };
  const person = personFrom("owner");
  if (!person) return { error: "The owner is not on the door." };
  const { origin, rpID } = relyingParty(request);
  // Older phones that cannot check a face or fingerprint: only when the installer set MAVREN_DEVICE_CHECK=relaxed.
  if (skip && wait.kind === "face-setup" && !strictDevice()) return { person, cookies: [setCookie(seal(person.id)), clearWait()] };
  if (wait.kind === "face-setup") {
    const verified = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: wait.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: strictDevice(),
    }).catch(() => null);
    if (!verified?.verified || (strictDevice() && !verified.registrationInfo.userVerified)) return { error: "This device did not check your face or fingerprint." };
    const credential = verified.registrationInfo.credential;
    const keys = await readKeys();
    keys.push({
      person: "owner",
      id: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString("base64url"),
      counter: credential.counter,
      home,
    });
    await writeKeys(keys);
  } else {
    const keys = await readKeys();
    const key = keys.find((item) => item.person === "owner" && item.id === (response as AuthenticationResponseJSON).id);
    if (!key) return { error: "This device is not the one you registered." };
    const verified = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge: wait.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: strictDevice(),
      credential: { id: key.id, publicKey: toBytes(key.publicKey), counter: key.counter },
    }).catch(() => null);
    if (!verified?.verified || (strictDevice() && !verified.authenticationInfo.userVerified)) return { error: "This device did not check your face or fingerprint." };
    key.counter = verified.authenticationInfo.newCounter;
    await writeKeys(keys);
  }
  return { person, cookies: [setCookie(seal(person.id)), clearWait()] };
}

export async function recoverOptions(request: Request): Promise<{ error: string } | { options: unknown; cookie: string }> {
  const places = (await readKeys()).filter((key) => key.person === "owner" && (key.home || key.away));
  if (!places.length) return { error: "You did not register the house or the place kept away from it. The company cannot open this seat." };
  const { rpID } = relyingParty(request);
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: strictDevice() ? "required" : "preferred",
    allowCredentials: places.map((key) => ({ id: key.id })),
  });
  const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "recover", challenge: options.challenge }, 10 * 60 * 1000));
  return { options, cookie };
}

export async function recoverSeat(
  request: Request,
  response: AuthenticationResponseJSON,
  spare: string,
  nextCode: string,
): Promise<{ error: string; locked?: boolean } | { step: "setup"; secret: string; backups: string[]; cookie: string }> {
  const wait = openBody<Wait>("wait", readWait(request));
  if (!wait || wait.kind !== "recover" || !wait.challenge) return { error: "Start again from a device you still have." };
  const code = nextCode.trim();
  const weak = codeProblem("owner", code);
  if (weak) return { error: weak };
  const keys = await readKeys();
  const key = keys.find((item) => item.person === "owner" && (item.home || item.away) && item.id === response.id);
  if (!key) return { error: "That was not the house, or the place kept away from it." };
  const { origin, rpID } = relyingParty(request);
  const verified = await verifyAuthenticationResponse({
    response,
    expectedChallenge: wait.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: strictDevice(),
    credential: { id: key.id, publicKey: toBytes(key.publicKey), counter: key.counter },
  }).catch(() => null);
  if (!verified?.verified || (strictDevice() && !verified.authenticationInfo.userVerified)) return { error: "This device did not check your face or fingerprint." };
  return exclusive("factors", async () => {
    const fresh = await readFactors();
    const current = fresh.owner;
    if (!current) return { error: "There is no paper code on file." };
    const left = await lockedFor("spare", "owner");
    if (left > 0) return { error: tooMany(left), locked: true };
    const index = current.backup.findIndex((hash) => codeMatches(hash, spare));
    if (index < 0) {
      await missed("spare", "owner");
      return { error: "That spare code is wrong or already used." };
    }
    current.backup.splice(index, 1);
    fresh.owner = current;
    await writeFactors(fresh);
    await forgiven("spare", "owner");
    key.counter = verified.authenticationInfo.newCounter;
    await writeKeys(keys.filter((item) => item.person !== "owner" || item.id === key.id));
    await saveCode("owner", code);
    await recordInAudit("The owner reset his code from a device he holds, with a spare code.");
    const secret = randomSecret();
    const backups = Array.from({ length: 8 }, () => spareCode());
    delete fresh.owner;
    await writeFactors(fresh);
    const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "setup", secret, backup: backups.map(hashCode) }, 10 * 60 * 1000));
    return { step: "setup" as const, secret, backups, cookie };
  });
}

export async function awayOptions(request: Request): Promise<{ error: string } | { options: unknown; cookie: string }> {
  const person = openSeal(readCookie(request));
  if (!person || person.role !== "chairman") return { error: "Only the owner can add the device kept away from the house." };
  const { rpID } = relyingParty(request);
  const existing = (await readKeys()).filter((key) => key.person === "owner");
  const options = await generateRegistrationOptions({
    rpName: BRAND,
    rpID,
    userName: "owner",
    userDisplayName: "The owner",
    userID: new TextEncoder().encode("owner-away"),
    attestationType: "none",
    excludeCredentials: existing.map((key) => ({ id: key.id })),
    authenticatorSelection: { userVerification: strictDevice() ? "required" : "preferred", residentKey: "preferred" },
  });
  const token = sealBody("away", { id: "owner", challenge: options.challenge }, 10 * 60 * 1000);
  return { options, cookie: `${AWAY}=${encodeURIComponent(token)}; ${cookieTail()}; Max-Age=600` };
}

export async function awaySave(request: Request, response: RegistrationResponseJSON): Promise<{ error: string } | { ok: true; cookie: string }> {
  const person = openSeal(readCookie(request));
  if (!person || person.role !== "chairman") return { error: "Only the owner can add the device kept away from the house." };
  const held = openBody<{ id: string; challenge?: string }>("away", readCookie(request, AWAY));
  if (!held?.challenge || held.id !== "owner") return { error: "Start again on the device that is kept away from the house." };
  const { origin, rpID } = relyingParty(request);
  const verified = await verifyRegistrationResponse({
    response,
    expectedChallenge: held.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: strictDevice(),
  }).catch(() => null);
  if (!verified?.verified || (strictDevice() && !verified.registrationInfo.userVerified)) return { error: "This device did not check your face or fingerprint." };
  const credential = verified.registrationInfo.credential;
  const keys = (await readKeys()).filter((key) => !(key.person === "owner" && key.away));
  keys.push({
    person: "owner",
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    home: false,
    away: true,
  });
  await writeKeys(keys);
  return { ok: true, cookie: `${AWAY}=; ${cookieTail()}; Max-Age=0` };
}

export async function readLedger(): Promise<Ledger> {
  const group = await readGroup();
  if (group.open !== "home") return (await readPacked(group.open)).ledger;
  const parsed = await readSealed<Ledger | null>(FILE, null);
  if (!parsed || typeof parsed !== "object" || !parsed.released || !parsed.kin) return initialLedger();
  if (trailBroken(parsed.audit ?? [])) throw new Error("The record was changed outside the book. Nothing was replaced.");
  return parsed;
}

export async function writeLedger(ledger: Ledger): Promise<void> {
  const group = await readGroup();
  if (group.open === "home") {
    await writeSealed(FILE, ledger);
    return;
  }
  await savePacked(group.open, { ledger });
}

export function forPerson(ledger: Ledger, role: Role): Ledger {
  return { ...ledger, role };
}

export function acceptLedger(prev: Ledger, next: Ledger, role: Role, who = ""): { ok: Ledger } | { error: string } {
  try {
    const result = authorChange(prev, next, role, todayStamp(), who);
    if ("error" in result) return result;
    return { ok: { ...result.ok, audit: sealTrail(result.ok.audit) } };
  } catch {
    return { error: "That change is not a bill this company has." };
  }
}
