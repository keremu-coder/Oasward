
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { BRAND } from "@/lib/brand";
import { siteOrigin } from "./site";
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
import { authorChange, bindCompany, companyLedger, ledgerForCompany, nowStamp, PRACTICE_NAME, todayStamp, useLiveNames, type Ledger, type Payment, type Role, type Vendor } from "./ledger";
import { sealTrail, trailBroken } from "./chain";
import { codeOk, codeProblem, hashSecretCode, isHashed } from "./codehash";
import { exclusive } from "./exclusive";
import { ConflictError, store } from "./store";
import { setSeatVerifier, sourceOf } from "./flood";
import { trialLeft, trialSentence } from "./trial";
import { afterMiss, FREE_TRIES, FREE_TRIES_ALL, tooMany, waitMs, type Strikes } from "./guard";
import { checkSecret, checkSetupKey } from "./secret";
import { hashCode, hashSpare, randomSecret, strongSpareCode, totpMatches, totpStep, codeMatches, clockSkew } from "./totp";
import { claimTotpStep, factorRef } from "./totpclaim.server";
import { isSealed, lockBox, lockBoxFor, newDataKey, openAny, scopeOfSealed } from "./vault";

const SEAT = "mavren-seat";
const SEAT_SECONDS = 7 * 24 * 60 * 60;
/** The owner can move money and freeze or release payments, so the owner's sign-in lasts hours, not days. Staff seats keep SEAT_SECONDS. */
const OWNER_SEAT_SECONDS = 12 * 60 * 60;
const WAIT = "mavren-wait";
/** The widest phone clock error accepted at setup: 16 hours, which covers any wrong time zone. */
const MAX_CLOCK_STEPS = 1920;
const AWAY = "mavren-away";
const FILE = path.join(process.cwd(), "data", "ledger.json");
const FACTORS = path.join(process.cwd(), "data", "factors.json");
const CODES = path.join(process.cwd(), "data", "codes.json");
const KEYS = path.join(process.cwd(), "data", "keys.json");
const CHALLENGES = path.join(process.cwd(), "data", "challenges.json");
const STRIKES = path.join(process.cwd(), "data", "strikes.json");
const GENS = path.join(process.cwd(), "data", "gens.json");
const KNOWN = path.join(process.cwd(), "data", "known-sources.json");
const COMPANY = path.join(process.cwd(), "data", "company.json");
const PEOPLE = path.join(process.cwd(), "data", "people.json");
const ALERTS = path.join(process.cwd(), "data", "alerts.json");
const LINKS = path.join(process.cwd(), "data", "bank-link.json");
const VAPID = path.join(process.cwd(), "data", "vapid.json");
const GROUP = path.join(process.cwd(), "data", "group.json");
const RECOVERY = path.join(process.cwd(), "data", "recovery.json");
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

/** People the owner adds. The seven chairs stay. These take the same roles, and none of them is a second owner. */
const EXTRA_ROLES: Role[] = ["finance", "procurement", "site", "counter", "witness"];
const EXTRA_ID = /^s[a-f0-9]{8}$/;
const ROLE_LINE: Record<Role, string> = {
  chairman: "owner",
  finance: "finance",
  procurement: "procurement",
  site: "site",
  counter: "gate counter",
  witness: "witness",
};

export type DoorPerson = { id: string; name: string; role: Role };

function cleanExtra(value: unknown): DoorPerson | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { id?: unknown; name?: unknown; role?: unknown };
  if (typeof raw.id !== "string" || !EXTRA_ID.test(raw.id)) return null;
  if (typeof raw.name !== "string") return null;
  const name = raw.name.replace(/[\r\n]+/g, " ").trim().slice(0, 60);
  if (name.length < 2) return null;
  if (typeof raw.role !== "string" || !EXTRA_ROLES.includes(raw.role as Role)) return null;
  return { id: raw.id, name, role: raw.role as Role };
}

async function readExtras(company = "home"): Promise<DoorPerson[]> {
  const raw = await readSealed<unknown>(scopePath(PEOPLE, company), []);
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const extras: DoorPerson[] = [];
  for (const item of raw) {
    const person = cleanExtra(item);
    if (!person || seen.has(person.id)) continue;
    seen.add(person.id);
    extras.push(person);
  }
  return extras.slice(0, 500);
}

/** Chairs included for one company. The owner cannot raise it. A signed licence sets MAVREN_SEAT_CAP. */
export function seatCap(): number {
  const raw = Number(process.env.MAVREN_SEAT_CAP);
  const chosen = Number.isFinite(raw) && raw >= DOOR.length ? Math.floor(raw) : 60;
  return Math.min(500, Math.max(DOOR.length, chosen));
}

function companyIdOk(id: string): boolean {
  return id === "home" || /^co-[a-f0-9]{8}$/.test(id);
}

function scopePath(file: string, company: string): string {
  if (!company || company === "home" || !companyIdOk(company)) return file;
  return path.join(path.dirname(file), `${path.basename(file, ".json")}-${company}.json`);
}

async function heldCompany(company: string): Promise<string | null> {
  if (!company || company === "home") return "home";
  if (!companyIdOk(company)) return null;
  const group = await readGroup();
  return group.companies.some((item) => item.id === company) ? company : null;
}

/** The chief executive of one company. Not in DOOR: it exists only inside a company that was started from an approved registration, and only for that company. */
export const CEO_ID = "ceo";
const CEO_PERSON: DoorPerson = { id: CEO_ID, name: "The chief executive", role: "chairman" };

/** The install owner is the only person who can act across companies. A company's chief executive has the owner's rights inside that one company and nowhere else. */
export function isOwner(person: { id: string } | null | undefined): boolean {
  return Boolean(person && person.id === "owner");
}

/** The active company's owner: the group owner across its companies, or that company's chief executive within their own company. */
export function isCompanyOwner(person: { id: string; role: string; company: string } | null | undefined): boolean {
  if (!person || person.role !== "chairman") return false;
  return person.id === "owner" || (person.id === CEO_ID && person.company !== "home");
}

/** Which company a signed-in person's reads and writes belong to. The group owner follows the company they have open. Everyone else, the chief executive included, is tied to their own. */
export function scopeOf(person: { id: string; company: string }): string | undefined {
  return person.id === "owner" ? undefined : person.company;
}

async function doorList(company = "home"): Promise<DoorPerson[]> {
  const base = company === "home" || !companyIdOk(company) ? DOOR : [CEO_PERSON, ...DOOR];
  return [...base, ...(await readExtras(company))];
}

export async function doorPeople(company = "home"): Promise<DoorPerson[]> {
  return doorList(company);
}

async function personById(id: string, company = "home"): Promise<DoorPerson | null> {
  return (await doorList(company)).find((item) => item.id === id) ?? null;
}

function hiddenLabel(person: DoorPerson, seen: Record<string, number>): string {
  seen[person.role] = (seen[person.role] ?? 0) + 1;
  if (DOOR.some((item) => item.id === person.id)) {
    if (person.role === "chairman") return "The owner";
    if (person.role === "finance") return "Finance";
    if (person.role === "procurement") return "Procurement";
    if (person.role === "site") return "Site";
    if (person.role === "counter") return "Gate";
    return "Witness";
  }
  const word = person.role === "counter" ? "Gate" : person.role === "finance" ? "Finance" : person.role === "procurement" ? "Procurement" : person.role === "site" ? "Site" : "Witness";
  return `${word} ${seen[person.role]}`;
}

async function publicDoor(id: string, company = "home"): Promise<string> {
  const seen: Record<string, number> = {};
  let label = "";
  for (const person of await doorList(company)) {
    const next = hiddenLabel(person, seen);
    if (person.id === id) label = next;
  }
  return label;
}

/** `offset` is how many 30-second steps this person's phone clock runs ahead (+) or behind (-), found when the phone was set up. */
type Factor = { secret: string; backup: string[]; offset?: number };

/** The six numbers, as made by the key on a phone whose clock is right, or whose clock was out by the amount found at setup. */
function factorStep(factor: Factor, digits: string): number | null {
  const now = totpStep(factor.secret, digits);
  if (now !== null) return now;
  return typeof factor.offset === "number" && factor.offset !== 0 ? totpStep(factor.secret, digits, Date.now() + factor.offset * 30_000) : null;
}

/**
 * Whether the six numbers are right AND have not been used before. The 30-second step they belong to is claimed, so the same numbers
 * cannot approve a second action on any route or application instance (see totpclaim.server.ts). A spare code is handled by the caller.
 */
async function acceptSix(factor: Factor, digits: string): Promise<"ok" | "no" | "replayed" | "unavailable"> {
  const step = factorStep(factor, digits);
  if (step === null) return "no";
  const got = await claimTotpStep(factorRef(factor.secret), step);
  return got === "claimed" ? "ok" : got;
}
export const SIX_REPLAYED = "Those six numbers were already used. Wait for the next six numbers on your phone (up to 30 seconds) and type those.";
export const SIX_UNAVAILABLE = "The six numbers could not be checked right now. Nothing was changed. Try again in a minute.";
type Wait =
  | { id: string; exp: number; kind: "factor"; co?: string }
  | { id: string; exp: number; kind: "setup"; secret: string; backup: string[]; co?: string }
  | { id: string; exp: number; kind: "face"; challenge?: string; co?: string }
  | { id: string; exp: number; kind: "face-setup"; challenge?: string; co?: string }
  | { id: string; exp: number; kind: "recover"; challenge?: string; co?: string };

export async function signIn(id: string, code: string, company = "home"): Promise<{ id: string; name: string; role: Role; company: string } | null> {
  const scope = id === "owner" ? "home" : company;
  const person = await personById(id, scope);
  if (!person) return null;
  const codes = await readCodes(scope);
  if (!codeOk(codes[id], code)) return null;
  if (!isHashed(codes[id])) await saveCode(id, code, scope);
  const book = id === "owner" ? await readCompany("owner") : await readBook(scope);
  return { id: person.id, name: book.seats[person.id] || person.name, role: person.role, company: id === "owner" ? "home" : scope };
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
  return sealBody("seat", { id: personId, v: 0 }, SEAT_SECONDS * 1000);
}

async function readGens(company = "home"): Promise<Record<string, number>> {
  return readSealed(scopePath(GENS, company), {} as Record<string, number>);
}

async function bumpGen(id: string, company = "home"): Promise<void> {
  const scope = id === "owner" ? "home" : company;
  await exclusive(`gens:${scope}`, async () => {
    const gens = await readGens(scope);
    gens[id] = (gens[id] ?? 0) + 1;
    await writeSealed(scopePath(GENS, scope), gens);
  });
}

/**
 * Ends a seat's sign-ins, but only for a sign-in that is still the current one. The check and the change happen under one lock, so a
 * cookie that was already ended, replaced or expired cannot end the newer sign-ins, however many times it is sent.
 */
async function bumpGenIfCurrent(id: string, company: string, seen: number): Promise<boolean> {
  const scope = id === "owner" ? "home" : company;
  return exclusive(`gens:${scope}`, async () => {
    const gens = await readGens(scope);
    if ((gens[id] ?? 0) !== seen) return false;
    gens[id] = seen + 1;
    await writeSealed(scopePath(GENS, scope), gens);
    return true;
  });
}

/** A sign-in that carries this seat's current version. An older copy stops working. The company is part of the signature. */
export async function issueSeat(personId: string, company = "home"): Promise<string> {
  const scope = personId === "owner" ? "home" : company;
  const gens = await readGens(scope);
  const payload = personId === "owner" ? { id: personId, v: gens[personId] ?? 0 } : { id: personId, v: gens[personId] ?? 0, co: scope };
  return sealBody("seat", payload, (personId === "owner" ? OWNER_SEAT_SECONDS : SEAT_SECONDS) * 1000);
}

export function openSeal(token: string | null): { id: string; name: string; role: Role } | null {
  const parsed = openBody<{ id: string }>("seat", token);
  if (!parsed) return null;
  const person = DOOR.find((item) => item.id === parsed.id);
  if (!person) return null;
  return { id: person.id, name: person.name, role: person.role };
}

/** The signature is not enough. The version must still be the one this seat is on, and the company must be the one on the signature. */
export async function liveSeat(token: string | null): Promise<{ id: string; name: string; role: Role; company: string } | null> {
  const parsed = openBody<{ id: string; v?: number; co?: string }>("seat", token);
  if (!parsed) return null;
  if (parsed.id === "owner") {
    const gens = await readGens("home");
    if ((parsed.v ?? 0) !== (gens.owner ?? 0)) return null;
    const group = await readGroup();
    const open = group.openBy.owner === "home" || group.companies.some((item) => item.id === group.openBy.owner) ? group.openBy.owner : "home";
    let place = open || "home";
    if (place !== "home" && !(await ownerMayEnter(place))) {
      // The company's permission ended or was taken back. Move the owner home before anything is read; if that cannot be done, refuse.
      try { await sendOwnerHome(place); } catch { return null; }
      place = "home";
    }
    const book = await readBook(place);
    return { id: "owner", name: book.seats.owner || "The owner", role: "chairman", company: place };
  }
  const company = await heldCompany(parsed.co || "home");
  if (!company || (parsed.co && parsed.co !== company)) return null;
  const person = await personById(parsed.id, company);
  if (!person || (person.role === "chairman" && person.id !== CEO_ID)) return null;
  const gens = await readGens(company);
  if ((parsed.v ?? 0) !== (gens[parsed.id] ?? 0)) return null;
  const book = await readBook(company);
  return { id: person.id, name: book.seats[person.id] || person.name, role: person.role, company };
}

export async function endSignIn(token: string | null): Promise<string[]> {
  // openBody refuses a forged or expired cookie. The generation check refuses one that was already ended or replaced.
  const parsed = openBody<{ id: string; v?: number; co?: string }>("seat", token);
  if (parsed?.id) {
    const company = parsed.id === "owner" ? "home" : await heldCompany(parsed.co || "home");
    if (company && (parsed.id === "owner" || !parsed.co || parsed.co === company)) await bumpGenIfCurrent(parsed.id, company, parsed.v ?? 0);
  }
  return clearedCookies();
}

function personFrom(id: string) {
  const person = DOOR.find((item) => item.id === id);
  if (!person) return null;
  return { id: person.id, name: person.name, role: person.role };
}

/**
 * A short stand-in for the caller's address, used by the sign-in counters. Only addresses the hosting proxy wrote are trusted:
 * x-real-ip, else the LAST x-forwarded-for entry (the one the proxy appended). Anything before that is the caller's own claim
 * and is ignored, so adding fake addresses to the header cannot dodge a lock. Not an address at all counts as "unknown".
 */
export function clientSource(request: Request): string {
  return sourceOf(request);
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

function keyFrom(text: string): Buffer {
  const key = Buffer.from(text.trim(), "base64url");
  if (key.length !== 32) throw new Error("The record key does not open this file. Nothing was replaced.");
  return key;
}

async function dataKey(): Promise<Buffer> {
  const fromEnv = process.env.MAVREN_DATA_KEY;
  if (fromEnv) return keyFrom(fromEnv);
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
      if (raw && isSealed(raw)) throw new Error("The record key is missing. Nothing was opened.");
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("The record key")) throw error;
    }
  }
  const key = newDataKey();
  await mkdir(path.dirname(DATA_KEY), { recursive: true });
  await writeFile(DATA_KEY, key, { mode: 0o600 });
  return key;
}

/**
 * The current key first, then any older keys kept for a rotation (MAVREN_DATA_KEY_PREVIOUS, comma separated).
 * Records are always written under the current key, so after a rotation the old key is only ever read from.
 */
async function dataKeys(): Promise<Buffer[]> {
  const keys = [await dataKey()];
  const older = process.env.MAVREN_DATA_KEY_PREVIOUS;
  if (older) {
    for (const text of older.split(",")) {
      if (!text.trim()) continue;
      // A mistyped old key is left out rather than stopping every record that the current key opens.
      try {
        keys.push(keyFrom(text));
      } catch {
        continue;
      }
    }
  }
  return keys;
}

/** Which company a stored file belongs to. Files shared by the whole install count as "home". */
function scopeOfFile(file: string): string {
  const match = /-(co-[a-f0-9]{8})\.json$/.exec(path.basename(file));
  return match ? match[1] : "home";
}

export function assertSealed(raw: string): void {
  if (isSealed(raw)) return;
  if (process.env.NODE_ENV === "production") throw new Error("The record is not sealed. Nothing was opened.");
}

/** Opens one stored record. A sealed record of another company, pasted into this file, is refused. */
async function openRecord(raw: string, file: string): Promise<string> {
  const plain = openAny(raw, await dataKeys());
  if (plain === null) throw new Error("The record key does not open this file. Nothing was replaced.");
  const owner = scopeOfSealed(raw);
  if (owner !== null && owner !== scopeOfFile(file)) throw new Error("The record belongs to another company. Nothing was opened.");
  return plain;
}

async function readSealed<T>(file: string, fallback: T): Promise<T> {
  const raw = await store().get(file);
  if (raw === null) return fallback;
  assertSealed(raw);
  if (!isSealed(raw)) return JSON.parse(raw) as T;
  return JSON.parse(await openRecord(raw, file)) as T;
}

/** Company keys switch on with MAVREN_COMPANY_KEYS=on. Until then records keep the original seal, so a rollback still opens them. */
async function writeSealed(file: string, value: unknown): Promise<void> {
  const key = await dataKey();
  const text = JSON.stringify(value);
  const sealed = process.env.MAVREN_COMPANY_KEYS === "on" ? lockBoxFor(text, key, scopeOfFile(file)) : lockBox(text, key);
  await store().put(file, sealed);
}

export type PhoneAlert = { endpoint: string; p256dh: string; auth: string };
export type AlertDoor = { phones: PhoneAlert[]; email: string; sms: string };

function cleanAlertDoor(value: unknown): AlertDoor {
  const empty: AlertDoor = { phones: [], email: "", sms: "" };
  if (!value || typeof value !== "object") return empty;
  const raw = value as Partial<AlertDoor>;
  const phones = (Array.isArray(raw.phones) ? raw.phones : [])
    .filter((item): item is PhoneAlert => Boolean(item) && typeof item.endpoint === "string" && item.endpoint.startsWith("https://"))
    .slice(0, 5)
    .map((item) => ({
      endpoint: item.endpoint.slice(0, 500),
      p256dh: typeof item.p256dh === "string" ? item.p256dh.slice(0, 200) : "",
      auth: typeof item.auth === "string" ? item.auth.slice(0, 200) : "",
    }));
  const email = typeof raw.email === "string" && raw.email.includes("@") ? raw.email.trim().slice(0, 80) : "";
  const sms = typeof raw.sms === "string" ? raw.sms.replace(/\D/g, "").slice(0, 15) : "";
  return { phones, email, sms };
}

export async function readAlertDoor(company = "home"): Promise<AlertDoor> {
  return cleanAlertDoor(await readSealed(scopePath(ALERTS, company), { phones: [], email: "", sms: "" }));
}

export async function writeAlertDoor(door: AlertDoor, company = "home"): Promise<void> {
  await writeSealed(scopePath(ALERTS, company), cleanAlertDoor(door));
}

export type BankLink = { id: string; account: string };

function cleanLink(value: unknown): BankLink | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<BankLink>;
  const id = typeof raw.id === "string" && /^[A-Za-z0-9]{16,40}$/.test(raw.id) ? raw.id : "";
  if (!id) return null;
  const digits = typeof raw.account === "string" ? raw.account.replace(/\D/g, "") : "";
  return { id, account: digits.length === 10 ? digits : "" };
}

export async function readBankLink(company = "home"): Promise<BankLink | null> {
  return cleanLink(await readSealed(scopePath(LINKS, company), null));
}

export async function writeBankLink(link: BankLink, company = "home"): Promise<void> {
  const clean = cleanLink(link);
  if (!clean) throw new Error("The bank link was not saved.");
  await writeSealed(scopePath(LINKS, company), clean);
}

export async function readVapid(): Promise<{ pem: string; raw: string } | null> {
  const stored = await readSealed<{ pem?: string; raw?: string } | null>(VAPID, null);
  if (!stored?.pem || !stored.raw) return null;
  return { pem: stored.pem, raw: stored.raw };
}

export async function writeVapid(pair: { pem: string; raw: string }): Promise<void> {
  await writeSealed(VAPID, { pem: pair.pem, raw: pair.raw });
}

export async function alertCompany(personId: string, forced?: string): Promise<string> {
  if (forced && companyIdOk(forced)) return forced;
  const group = await readGroup();
  const open = group.openBy[personId] ?? group.open ?? "home";
  return companyIdOk(open) ? open : "home";
}

export type CompanyBook = {
  name: string;
  seats: Record<string, string>;
  vendors: Vendor[];
  payments: Payment[];
  live: boolean;
  /** The company's public key. The private key is not stored. */
  key?: string;
};

export function emptyCompany(): CompanyBook {
  return { name: PRACTICE_NAME, seats: {}, vendors: [], payments: [], live: false };
}

function asCompany(value: unknown): CompanyBook {
  const base = emptyCompany();
  if (!value || typeof value !== "object") return base;
  const raw = value as Partial<CompanyBook>;
  const seats: Record<string, string> = {};
  if (raw.seats && typeof raw.seats === "object") {
    for (const [id, value] of Object.entries(raw.seats)) {
      if (!DOOR.some((person) => person.id === id) && !EXTRA_ID.test(id)) continue;
      if (typeof value === "string" && value.trim()) seats[id] = value.trim().slice(0, 60);
    }
  }
  return {
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : base.name,
    seats,
    vendors: Array.isArray(raw.vendors) ? raw.vendors : [],
    payments: Array.isArray(raw.payments) ? raw.payments : [],
    live: raw.live === true,
    ...(typeof raw.key === "string" && /^[A-Za-z0-9_-]{40,200}$/.test(raw.key) ? { key: raw.key } : {}),
  };
}

export type GroupFile = { open: string; openBy: Record<string, string>; companies: { id: string; name: string }[]; started?: string };

function bookPath(id: string): string | null {
  if (!/^co-[a-f0-9]{8}$/.test(id)) return null;
  return path.join(process.cwd(), "data", `book-${id}.json`);
}

export function publicGroup(group: GroupFile, owner: boolean): { open: string; companies: { id: string; name: string }[] } {
  if (!owner) return { open: "home", companies: [] };
  return { open: group.open, companies: group.companies };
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
  const openBy: Record<string, string> = {};
  const rawBy = raw?.openBy;
  if (rawBy && typeof rawBy === "object") {
    for (const [id, book] of Object.entries(rawBy)) {
      if (typeof book === "string" && (book === "home" || companies.some((item) => item.id === book))) openBy[id] = book;
    }
  }
  const started = typeof raw?.started === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.started) ? raw.started : undefined;
  return { open, openBy, companies, ...(started ? { started } : {}) };
}

export type GroupRow = { id: string; name: string; open: boolean; live: boolean; bills: number; waiting: number; sealed: string[]; locked?: boolean };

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
    if (!isSealed(raw)) company = asCompany(JSON.parse(raw));
    else company = asCompany(JSON.parse(await openRecord(raw, COMPANY)));
  }
  const parsed = await readSealed<Ledger | null>(FILE, null);
  if (parsed && trailBroken(parsed.audit ?? [])) throw new Error("The record was changed outside the book. Nothing was replaced.");
  return { company, ledger: ledgerForCompany(company, parsed) };
}

export function licensedInstall(): boolean {
  return process.env.OASWARD_LICENSED === "yes";
}

/** The day this install started, written once. A licence on the server ends the count. */
export async function trialView(today = todayStamp()): Promise<{ left: number | null; sentence: string; started: string }> {
  const licensed = licensedInstall();
  const group = await readGroup();
  if (group.started) {
    const left = trialLeft(group.started, today, licensed);
    return { left, sentence: trialSentence(left), started: group.started };
  }
  return exclusive("group", async () => {
    const fresh = await readGroup();
    const started = fresh.started ?? today;
    if (!fresh.started) await writeGroup({ ...fresh, started });
    const left = trialLeft(started, today, licensed);
    return { left, sentence: trialSentence(left), started };
  });
}

export async function groupBrief(): Promise<GroupRow[]> {
  const group = await readGroup();
  const home = await quietHome();
  const rows: GroupRow[] = [brief("home", home.company.name, group.open === "home", home.company, home.ledger)];
  for (const item of group.companies) {
    if (!(await ownerMayEnter(item.id))) {
      // No permission from that company: its name is on the install list, nothing from its books is.
      rows.push({ id: item.id, name: item.name, open: false, live: false, bills: 0, waiting: 0, sealed: [], locked: true });
      continue;
    }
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
  if (cleanName === PRACTICE_NAME) return { error: "That name belongs to the demonstration company. Write the real company." };
  const id = `co-${randomBytes(4).toString("hex")}`;
  const file = bookPath(id);
  if (!file) return { error: "That company was not added." };
  try {
    await exclusive("ledger", async () => {
      await exclusive("group", async () => {
        const group = await readGroup();
        const started = group.started ?? todayStamp();
        const left = trialLeft(started, todayStamp(), licensedInstall());
        if (left !== null && left < 0) throw new Error(trialSentence(left));
        if (left !== null && group.companies.length >= 1) throw new Error("The trial holds one company. The next company is on the licence.");
        if (group.companies.length >= 40) throw new Error("This install holds 40 companies. Another one was not added.");
        const ledger = companyLedger(cleanName, 50_000_000, "trade");
        ledger.audit = sealTrail(ledger.audit);
        await writeSealed(file, { company: { name: cleanName, seats: {}, vendors: [], payments: [], live: true }, ledger });
        group.companies.push({ id, name: cleanName });
        group.open = id;
        group.openBy = { ...group.openBy, owner: id };
        group.started = started;
        await writeGroup(group);
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "That company was not added.";
    return { error: message };
  }
  return { ok: true };
}

const OWNER_ACCESS = path.join(process.cwd(), "data", "owner-access.json");
export type OwnerAccess = { by: string; at: number; until: number };

/** MAVREN_OWNER_CONSENT=required: the install owner may open a company only while that company's chief executive has allowed it. Off by default, so a group that owns its companies is unchanged. */
export function ownerConsentRequired(): boolean {
  return process.env.MAVREN_OWNER_CONSENT === "required";
}

export async function ownerAccessFor(company: string, now = Date.now()): Promise<OwnerAccess | null> {
  if (company === "home" || !companyIdOk(company)) return null;
  const raw = await readSealed<unknown>(scopePath(OWNER_ACCESS, company), null);
  if (!raw || typeof raw !== "object") return null;
  const item = raw as { by?: unknown; at?: unknown; until?: unknown };
  if (typeof item.by !== "string" || typeof item.at !== "number" || typeof item.until !== "number") return null;
  return item.until > now ? { by: item.by, at: item.at, until: item.until } : null;
}

/** True when the owner may be inside this company right now. A record that cannot be read counts as no permission. */
export async function ownerMayEnter(company: string): Promise<boolean> {
  if (!ownerConsentRequired() || company === "home") return true;
  return (await ownerAccessFor(company).catch(() => null)) !== null;
}

async function sendOwnerHome(company: string): Promise<void> {
  await exclusive("ledger", async () => {
    await exclusive("group", async () => {
      const group = await readGroup();
      let changed = false;
      if (group.openBy.owner === company) { group.openBy = { ...group.openBy, owner: "home" }; changed = true; }
      if (group.open === company) { group.open = "home"; changed = true; }
      if (changed) await writeGroup(group);
    });
  });
}

function chiefOf(person: { id: string; company: string }): string | null {
  return person.id === CEO_ID && person.company !== "home" && companyIdOk(person.company) ? person.company : null;
}

/** Only that company's chief executive. The permission is for 1 to 72 hours, is written in the company's own trail first, and can be taken back at any time. */
export async function grantOwnerAccess(person: { id: string; company: string }, hours: unknown): Promise<{ ok: true; until: number } | { error: string }> {
  const company = chiefOf(person);
  if (!company) return { error: "Only the company's chief executive can allow that." };
  if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > 72) return { error: "Choose between 1 and 72 hours." };
  const now = Date.now();
  const until = now + hours * 3_600_000;
  try {
    await recordInAudit(`The chief executive allowed the install owner to open this company's books for ${hours} ${hours === 1 ? "hour" : "hours"}.`, company);
    await exclusive(`owner-access:${company}`, () => writeSealed(scopePath(OWNER_ACCESS, company), { by: person.id, at: now, until }));
  } catch {
    return { error: "That was not saved. Nothing was changed." };
  }
  return { ok: true, until };
}

export async function revokeOwnerAccess(person: { id: string; company: string }): Promise<{ ok: true } | { error: string }> {
  const company = chiefOf(person);
  if (!company) return { error: "Only the company's chief executive can take that back." };
  try {
    await exclusive(`owner-access:${company}`, () => writeSealed(scopePath(OWNER_ACCESS, company), null));
    await sendOwnerHome(company);
  } catch {
    return { error: "That was not saved. Try again." };
  }
  await recordInAudit("The chief executive took back the install owner's access to this company's books.", company).catch(() => undefined);
  return { ok: true };
}

export async function openCompany(id: string, personId = "owner"): Promise<{ ok: true } | { error: string }> {
  if (personId !== "owner") return { error: "Only the owner moves between companies." };
  if (id !== "home" && !(await ownerMayEnter(id))) return { error: "That company has not allowed the install owner in. Its chief executive can allow it for a limited time." };
  // The install owner can read every company on the install. Each time they move into a company that is not their own home book,
  // the company's own audit trail gets a line, which that company's chief executive can read. If the line cannot be kept, the company is not opened.
  const before = await readGroup().catch(() => null);
  if (before && id !== "home" && before.companies.some((item) => item.id === id) && (before.openBy?.[personId] ?? before.open) !== id) {
    try {
      await recordInAudit("The install owner opened this company's books.", id);
    } catch {
      return { error: "The record of this visit could not be kept, so the company was not opened." };
    }
  }
  try {
    await exclusive("ledger", async () => {
      await exclusive("group", async () => {
        const group = await readGroup();
        if (id !== "home" && !group.companies.some((item) => item.id === id)) {
          throw new Error("That company is not on this install.");
        }
        const chosen = id === "home" ? "home" : id;
        group.openBy = { ...group.openBy, [personId]: chosen };
        if (personId === "owner") group.open = chosen;
        await writeGroup(group);
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "That company did not open.";
    return { error: message };
  }
  return { ok: true };
}

async function readBook(company: string): Promise<CompanyBook> {
  const book = company === "home" ? await readHomeCompany() : opened((await readPacked(company)).company);
  await paintExtras(book, company);
  return book;
}

export async function readCompany(forPerson?: string, forced?: string): Promise<CompanyBook> {
  if (forced && companyIdOk(forced)) return readBook(forced);
  const group = await readGroup();
  const open = forPerson ? (group.openBy[forPerson] ?? "home") : group.open;
  return readBook(open);
}

async function readHomeCompany(): Promise<CompanyBook> {
  const raw = await store().get(COMPANY);
  if (raw === null) return opened(emptyCompany());
  assertSealed(raw);
  if (!isSealed(raw)) return opened(asCompany(JSON.parse(raw)));
  return opened(asCompany(JSON.parse(await openRecord(raw, COMPANY))));
}

function opened(book: CompanyBook): CompanyBook {
  bindCompany(book);
  return book;
}

/** The seven chairs are named on the company. People added later count in the same rules, and only for this company. */
async function paintExtras(book: CompanyBook, company = "home"): Promise<void> {
  if (!book.live) return;
  const extras = await readExtras(company);
  if (!extras.length) return;
  const nameOf = (person: DoorPerson) => (book.seats[person.id] || person.name).trim();
  useLiveNames(
    [book.seats.amaka, book.seats.chinedu, book.seats.tunde, ...extras.filter((person) => person.role === "finance" || person.role === "procurement" || person.role === "site").map(nameOf)].filter(
      (name): name is string => Boolean(name && name.trim()),
    ),
    [book.seats.ibrahim, book.seats.fatima, ...extras.filter((person) => person.role === "counter").map(nameOf)].filter((name): name is string => Boolean(name && name.trim())),
  );
}

export async function writeCompany(book: CompanyBook, forced?: string): Promise<void> {
  const group = await readGroup();
  const open = forced && companyIdOk(forced) ? forced : group.open;
  if (open === "home") await writeSealed(COMPANY, book);
  else await savePacked(open, { company: book });
  bindCompany(book);
  await paintExtras(book, open);
}

/** Strict (default): the device must check a face or fingerprint. Set MAVREN_DEVICE_CHECK=relaxed for older phones that cannot. */
function strictDevice(): boolean {
  return process.env.MAVREN_DEVICE_CHECK !== "relaxed";
}

type DoorSeats = { used: number; included: number };
type DoorStateBase = Awaited<ReturnType<typeof readDoorState>>;
/** A signed-in caller always gets the seat count; a stranger gets `seats: null`. */
export async function doorState(signedIn: true, company?: string, revealNames?: boolean): Promise<DoorStateBase & { seats: DoorSeats }>;
export async function doorState(signedIn?: boolean, company?: string, revealNames?: boolean): Promise<DoorStateBase>;
export async function doorState(signedIn = false, company = "home", revealNames = false): Promise<DoorStateBase> {
  return readDoorState(signedIn, company, revealNames);
}

async function readDoorState(signedIn: boolean, company: string, revealNames: boolean) {
  const scope = (await heldCompany(company)) || "home";
  const [codes, extras, group, homeCodes] = await Promise.all([
    readCodes(scope),
    readExtras(scope),
    readGroup(),
    scope === "home" ? Promise.resolve(null) : readCodes("home"),
  ]);
  const book = signedIn ? await readBook(scope) : null;
  const seen: Record<string, number> = {};
  const chairs = scope === "home" ? DOOR : [CEO_PERSON, ...DOOR];
  // Whether the owner has a code is already public (needsOwnerCode, which the first-claim screen needs), so the owner seat reports it
  // truthfully and the two fields can never disagree. Every other seat still shows true to a stranger, so the list does not reveal who has a code.
  const ownerHasCode = Boolean((homeCodes ?? codes).owner);
  const people = [...chairs, ...extras].map((person) => {
    const added = !chairs.some((item) => item.id === person.id);
    return {
      id: person.id,
      name: signedIn ? book?.seats[person.id] || person.name : hiddenLabel(person, seen),
      hasCode: signedIn ? Boolean(codes[person.id]) : person.id === "owner" ? ownerHasCode : true,
      role: person.role,
      added,
    };
  });
  const homeName = signedIn && revealNames ? (scope === "home" && book ? book.name : (await readHomeCompany()).name) : "This book";
  return {
    people,
    companies: signedIn && revealNames
      ? [{ id: "home", name: homeName }, ...group.companies.map((item) => ({ id: item.id, name: item.name }))]
      : [{ id: "home", name: "This book" }, ...group.companies.map((item, index) => ({ id: item.id, name: `Company ${index + 2}` }))],
    companyId: scope,
    // The licence cap and how many seats are in use are business information: only a signed-in person is told.
    seats: (signedIn ? { used: people.length, included: seatCap() } : null) as DoorSeats | null,
    needsOwnerCode: !ownerHasCode,
    company: signedIn && book ? { name: book.name, seats: book.seats, ownBills: book.payments.length, live: book.live } : null,
  };
}

async function readFactors(company = "home"): Promise<Record<string, Factor>> {
  return readSealed(scopePath(FACTORS, company), {} as Record<string, Factor>);
}

async function writeFactors(factors: Record<string, Factor>, company = "home"): Promise<void> {
  await writeSealed(scopePath(FACTORS, company), factors);
}

type StrikeBook = Record<string, Strikes>;

function strikeFor(key: string, id: string): boolean {
  const parts = key.split(":");
  return parts[1] === id || parts[2] === id;
}

// A wrong try locks only the address it came from, so a stranger cannot lock the owner out from his
// own phone. Tries from every address also add up for that person; past FREE_TRIES_ALL they hold
// back new addresses, so changing address does not buy endless guesses. Addresses where that person
// already got the code right keep working. With no address (source ""), the old per-person count is used.
const KNOWN_KEEP = 8;

function strikeKeys(step: string, id: string, source: string, company: string): { own: string; all: string } {
  const all = `${step}:${company}:${id}`;
  return { own: source ? `${all}:${source}` : all, all };
}

async function knownSource(id: string, source: string, company: string): Promise<boolean> {
  if (!source) return false;
  const known = await readSealed<Record<string, string[]>>(KNOWN, {});
  return (known[`${company}:${id}`] ?? []).includes(source);
}

async function rememberSource(id: string, source: string, company: string): Promise<void> {
  if (!source) return;
  await exclusive("known-sources", async () => {
    const known = await readSealed<Record<string, string[]>>(KNOWN, {});
    const key = `${company}:${id}`;
    const list = (known[key] ?? []).filter((item) => item !== source);
    list.unshift(source);
    known[key] = list.slice(0, KNOWN_KEEP);
    await writeSealed(KNOWN, known);
  });
}

async function forgetSources(id: string, company: string): Promise<void> {
  await exclusive("known-sources", async () => {
    const known = await readSealed<Record<string, string[]>>(KNOWN, {});
    const key = `${company}:${id}`;
    if (!(key in known)) return;
    delete known[key];
    await writeSealed(KNOWN, known);
  });
}

async function lockedFor(step: string, id: string, source = "", company = "home"): Promise<number> {
  const book = await readSealed<StrikeBook>(STRIKES, {});
  const { own, all } = strikeKeys(step, id, source, company);
  const now = Date.now();
  const mine = waitMs(book[own], now);
  if (own === all) return mine;
  const total = waitMs(book[all], now);
  if (total === 0 || (await knownSource(id, source, company))) return mine;
  return Math.max(mine, total);
}

async function missed(step: string, id: string, source = "", company = "home"): Promise<void> {
  await exclusive("strikes", async () => {
    const book = await readSealed<StrikeBook>(STRIKES, {});
    const { own, all } = strikeKeys(step, id, source, company);
    const now = Date.now();
    // Freezing payments is the emergency direction: its own wrong tries are slowed, but a lock on it never lasts longer than a minute.
    const longest = step === FREEZE_STEP ? 1 : undefined;
    book[own] = afterMiss(book[own], now, FREE_TRIES, longest);
    if (own !== all) book[all] = afterMiss(book[all], now, FREE_TRIES_ALL, longest);
    await writeSealed(STRIKES, book);
  });
}

async function forgiven(step: string, id: string, source = "", company = "home"): Promise<void> {
  // Only this address is cleared. The count from every address is left to fade, so a stranger's
  // tries are not wiped out each time the real person signs in.
  await exclusive("strikes", async () => {
    const book = await readSealed<StrikeBook>(STRIKES, {});
    const { own } = strikeKeys(step, id, source, company);
    if (!(own in book)) return;
    delete book[own];
    await writeSealed(STRIKES, book);
  });
}

type Begun =
  | { error: string; locked?: boolean }
  | { step: "setup" | "factor"; secret?: string; backups?: string[]; cookie: string }
  | { step: "in"; person: { id: string; name: string; role: Role }; cookies: string[] };

/** One attempt at a time per person, so many guesses sent together cannot all be checked before the first miss is counted. */
export function beginSignIn(id: string, code: string, source = "here", company = "home", waiting: string | null = null): Promise<Begun> {
  return exclusive(`attempt:code:${company}:${id}`, () => beginSignInNow(id, code, source, company, waiting));
}

/** What a stranger is told when a sign-in for anyone but the owner fails, whatever the reason. The reason goes to the server log only. */
export const GENERIC_REFUSAL = "That person and code do not match.";

let dummyHash: string | null = null;
const spareHash = (): string => (dummyHash ??= hashSecretCode(randomBytes(12).toString("hex")));

/** Why a sign-in was refused, for the people who run the server. It never carries what was typed, and a seat name is logged only when it is a real seat. */
function refused(reason: "company_unknown" | "seat_unknown" | "no_code" | "wrong_code", seat: string, scope: string): void {
  console.warn(JSON.stringify({ event: "signin_refused", reason, seat, scope: scope === "home" ? "home" : "company" }));
}

async function beginSignInNow(id: string, code: string, source: string, company: string, waiting: string | null = null): Promise<Begun> {
  const ownerSeat = id === "owner";
  const scope = ownerSeat ? "home" : await heldCompany(company);
  if (!scope) {
    // Take the same time as a real check, so how long the answer takes does not say that the company is missing.
    codeOk(spareHash(), code);
    refused("company_unknown", "unknown", "company");
    return { error: GENERIC_REFUSAL };
  }
  const [person, left, codes] = await Promise.all([
    personById(id, scope),
    lockedFor("code", id, source, scope),
    readCodes(scope),
  ]);
  if (person && left > 0) return { error: tooMany(left), locked: true };
  const stored = person ? codes[id] : undefined;
  // One hash check on every path. Without it, a seat with no code would answer faster than a seat with one.
  const matched = stored ? codeOk(stored, code) : (codeOk(spareHash(), code), false);
  if (!person || !stored || !matched) {
    if (person) await missed("code", id, source, scope);
    refused(!person ? "seat_unknown" : !stored ? "no_code" : "wrong_code", person ? person.id : "unknown", scope);
    // Whether the owner has a code is already public (needsOwnerCode), so the owner keeps the plain sentences.
    if (ownerSeat) return { error: stored ? "That code does not match that person." : "The owner has not given you a code." };
    return { error: GENERIC_REFUSAL };
  }
  if (!isHashed(codes[id])) await saveCode(id, code, scope);
  const [, , factors] = await Promise.all([forgiven("code", id, source, scope), rememberSource(id, source, scope), readFactors(scope)]);
  const factor = factors[person.id];
  if (!factor) {
    // Starting again before the phone is set up must not change the key the person has already put in the app.
    // Only a still-valid setup cookie that this same person got after the right code is reused; anything else makes a new key.
    const earlier = openBody<Wait>("wait", waiting);
    const reuse = earlier && earlier.kind === "setup" && earlier.id === person.id && (earlier.co || "home") === scope && /^[A-Z2-7]{32}$/.test(earlier.secret) ? earlier.secret : null;
    const secret = reuse ?? randomSecret();
    const backups = Array.from({ length: 8 }, () => strongSpareCode());
    const token = sealBody("wait", { id: person.id, kind: "setup", secret, backup: backups.map(hashSpare), co: scope }, 10 * 60 * 1000);
    return { step: "setup", secret, backups, cookie: waitCookie(token) };
  }
  const token = sealBody("wait", { id: person.id, kind: "factor", co: scope }, 10 * 60 * 1000);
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
  const person = await liveSeat(readCookie(request));
  if (!person || person.role !== "chairman") return { error: "Only the owner can give a code." };
  // A company's chief executive can give codes to the people of their own company. Nobody but the owner can touch the owner's code.
  if (id === "owner" && !isOwner(person)) return { error: "Only the owner can change the owner's code." };
  // The chief executive's own code is set by the chief executive at registration. The install owner may reset it, and the company's record says so.
  if (id === CEO_ID && ownerConsentRequired()) return { error: "Customer consent does not allow the install owner to replace the chief executive's identity." };
  if (id === CEO_ID && !isOwner(person)) return { error: "The chief executive's code is changed by the owner of the install." };
  const scope = id === "owner" ? "home" : person.company;
  const target = await personById(id, scope);
  if (!target) return { error: "That person is not on the door." };
  const weak = codeProblem(id === "owner" ? "owner" : "other", code);
  if (weak) return { error: weak };
  await saveCode(id, code.trim(), scope);
  await forgetSources(id, scope);
  await bumpGen(id, scope);
  await recordInAudit(`A new code was set for ${target.name}. It opens this company only.`, scope);
  return { ok: true };
}

/** The chief executive changes their own code. It needs the current code, counts wrong tries, and signs every other device out. */
export async function changeOwnCode(request: Request, current: string, next: string): Promise<{ error: string; locked?: boolean } | { ok: true }> {
  const person = await liveSeat(readCookie(request));
  if (!person || person.id !== CEO_ID) return { error: "Only the chief executive of a company changes this code here." };
  const source = clientSource(request);
  return exclusive(`codechange:${person.company}`, async () => {
    const left = await lockedFor("codechange", CEO_ID, source, person.company);
    if (left > 0) return { error: tooMany(left), locked: true };
    const codes = await readCodes(person.company);
    if (!codes[CEO_ID] || !codeOk(codes[CEO_ID], current)) {
      await missed("codechange", CEO_ID, source, person.company);
      return { error: "The current code does not match." };
    }
    const weak = codeProblem("owner", next);
    if (weak) return { error: weak };
    if (codeOk(codes[CEO_ID], next)) return { error: "Choose a code that is different from the current one." };
    await forgiven("codechange", CEO_ID, source, person.company);
    await saveCode(CEO_ID, next.trim(), person.company);
    await forgetSources(CEO_ID, person.company);
    await bumpGen(CEO_ID, person.company);
    await recordInAudit("The chief executive changed their own sign-in code. Every device was signed out.", person.company);
    return { ok: true };
  });
}

/** The owner of the install sets a temporary code for a company's chief executive who has lost theirs. The owner code is typed again. The chief executive changes it at once. */
export function resetCeoCode(request: Request, id: string, ownerCode: string, temporary: string): Promise<{ error: string; locked?: boolean } | { ok: true }> {
  return exclusive("attempt:registry", async () => {
    if (!(await registryOwner(request))) return { error: "Only the owner of this install can reset a chief executive's code." };
    if (ownerConsentRequired()) return { error: "The install owner cannot reset a customer's chief executive code in customer-consent mode. The chief executive must use their own recovery process." };
    const book = await readRegistry();
    const item = book.items.find((row) => row.id === id);
    if (!item || item.status !== "live" || !item.companyId) return { error: "That company is not running." };
    const source = clientSource(request);
    const left = await lockedFor("registrydecide", "owner", source);
    if (left > 0) return { error: tooMany(left), locked: true };
    const codes = await readCodes();
    if (!codes.owner || !codeOk(codes.owner, ownerCode)) {
      await missed("registrydecide", "owner", source);
      return { error: "Type the owner code again. That one does not match." };
    }
    await forgiven("registrydecide", "owner", source);
    const weak = codeProblem("owner", temporary);
    if (weak) return { error: weak };
    await saveCode(CEO_ID, temporary.trim(), item.companyId);
    await forgetSources(CEO_ID, item.companyId);
    await bumpGen(CEO_ID, item.companyId);
    await recordInAudit(`The owner of the install set a temporary sign-in code for the chief executive. The chief executive must change it after signing in.`, item.companyId);
    await recordInAudit(`A temporary sign-in code was set for the chief executive of ${item.company}.`);
    return { ok: true };
  });
}

export async function addSeat(request: Request, name: string, role: string): Promise<{ error: string } | { ok: true; person: DoorPerson; door: string }> {
  const actor = await liveSeat(readCookie(request));
  if (!actor || actor.role !== "chairman") return { error: "Only the owner can add a person." };
  const scope = actor.company;
  const cleanName = name.replace(/[\r\n]+/g, " ").trim().slice(0, 60);
  if (cleanName.length < 2) return { error: "Write the person's name." };
  if (!EXTRA_ROLES.includes(role as Role)) return { error: "There is one owner. This person takes finance, procurement, site, the gate, or witness." };
  const made = await exclusive(`people:${scope}`, async (): Promise<{ error: string } | { ok: true; person: DoorPerson }> => {
    const extras = await readExtras(scope);
    const cap = seatCap();
    if (DOOR.length + extras.length >= cap) return { error: `${cap} chairs are included for this company. The next person is on the licence.` };
    if (extras.length >= 500) return { error: "This company cannot hold another person." };
    const company = await readBook(scope);
    const want = cleanName.toLowerCase();
    const taken = [...DOOR, ...extras].some((item) => (company.seats[item.id] || item.name).trim().toLowerCase() === want);
    if (taken) return { error: "That name is already on a chair. One person does not hold two keys." };
    const person: DoorPerson = { id: `s${randomBytes(4).toString("hex")}`, name: cleanName, role: role as Role };
    await writeSealed(scopePath(PEOPLE, scope), [...extras, person]);
    return { ok: true, person };
  });
  if ("error" in made) return made;
  await recordInAudit(`${made.person.name} was added as ${ROLE_LINE[made.person.role]}. This chair does not open another company.`, scope);
  return { ok: true, person: made.person, door: await publicDoor(made.person.id, scope) };
}

export async function dropSeat(request: Request, id: string): Promise<{ error: string } | { ok: true }> {
  const actor = await liveSeat(readCookie(request));
  if (!actor || actor.role !== "chairman") return { error: "Only the owner can remove a person." };
  const scope = actor.company;
  if (DOOR.some((item) => item.id === id)) return { error: "That chair opened with the company. Change the code, or add another person." };
  const target = (await readExtras(scope)).find((item) => item.id === id);
  if (!target) return { error: "That person is not on the door." };
  await exclusive(`people:${scope}`, async () => {
    const extras = (await readExtras(scope)).filter((item) => item.id !== id);
    await writeSealed(scopePath(PEOPLE, scope), extras);
  });
  await exclusive(`erase:${scope}:${id}`, async () => {
    const codes = await readCodes(scope);
    if (codes[id]) {
      delete codes[id];
      await writeCodes(codes, scope);
    }
    const factors = await readFactors(scope);
    if (factors[id]) {
      delete factors[id];
      await writeFactors(factors, scope);
    }
    const keys = await readKeys();
    const left = keys.filter((key) => key.person !== id);
    if (left.length !== keys.length) await writeKeys(left);
    const strikes = await readSealed<StrikeBook>(STRIKES, {});
    let changed = false;
    for (const key of Object.keys(strikes)) {
      if (strikeFor(key, id)) {
        delete strikes[key];
        changed = true;
      }
    }
    if (changed) await writeSealed(STRIKES, strikes);
    await forgetSources(id, scope);
    await bumpGen(id, scope);
    const company = await readBook(scope);
    if (company.seats[id]) {
      const seats = { ...company.seats };
      delete seats[id];
      await writeCompany({ ...company, seats }, scope);
    }
  });
  await retireInCore(scope, id);
  await recordInAudit(`${target.name} was taken off this company. The old sign-in no longer opens it.`, scope);
  return { ok: true };
}

/** Takes the seat's role away in the new database too. Never fails the removal: the live sign-in is already closed, this only closes the second door. */
async function retireInCore(scope: string, id: string): Promise<void> {
  try {
    const { coreEnabled } = await import("./core.server");
    if (!coreEnabled()) return;
    const { coreOwner } = await import("./support.server");
    const { retireSeat } = await import("./people.server");
    const book = await readBook(scope);
    await retireSeat(await coreOwner(scope, book.name), id);
  } catch {
    // The seat cannot sign in any more, so it cannot reach the new database either. The next check will show it.
  }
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
  const person = await liveSeat(readCookie(request));
  if (!person) return { error: "Sign in on this device, then delete the seat.", status: 401 };
  if (word.trim().toUpperCase() !== "DELETE") return { error: "Type DELETE to confirm.", status: 400 };
  if (book && !isOwner(person)) return { error: "Only the group owner can erase the company copy.", status: 403 };
  const scope = isOwner(person) ? "home" : person.company;
  await exclusive(`erase:${scope}:${person.id}`, async () => {
    const codes = await readCodes(scope);
    if (codes[person.id]) {
      delete codes[person.id];
      await writeCodes(codes, scope);
    }
    const factors = await readFactors(scope);
    if (factors[person.id]) {
      delete factors[person.id];
      await writeFactors(factors, scope);
    }
    const keys = await readKeys();
    const left = keys.filter((key) => key.person !== person.id);
    if (left.length !== keys.length) await writeKeys(left);
    const strikes = await readSealed<StrikeBook>(STRIKES, {});
    let changed = false;
    for (const key of Object.keys(strikes)) {
      if (strikeFor(key, person.id)) {
        delete strikes[key];
        changed = true;
      }
    }
    if (changed) await writeSealed(STRIKES, strikes);
    await forgetSources(person.id, scope);
    await bumpGen(person.id, scope);
    const company = await readBook(isOwner(person) ? person.company : scope);
    if (book && isOwner(person)) {
      await writeCompany(emptyCompany(), person.company);
    } else if (company.seats[person.id]) {
      const seats = { ...company.seats };
      delete seats[person.id];
      await writeCompany({ ...company, seats }, isOwner(person) ? person.company : scope);
    }
  });
  try {
    await recordInAudit(
      book
        ? "The owner deleted the owner seat and the company copy. Sign-in for that seat is gone. The record of decisions stays."
        : "A person deleted their own seat. The code, the phone key and the device for that seat are gone. The company's payment record stays.",
      person.company,
    );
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
async function saveCode(id: string, code: string, company = "home"): Promise<void> {
  const scope = id === "owner" ? "home" : company;
  const hashed = hashSecretCode(code);
  await exclusive(`codes:${scope}`, async () => {
    const codes = await readCodes(scope);
    codes[id] = hashed;
    await writeCodes(codes, scope);
  });
}

/** Adds one line to the audit trail that the browser cannot edit. */
async function recordInAudit(text: string, company = "home", tone: "ok" | "alert" = "ok", once = false): Promise<void> {
  await exclusive(`ledger:${company}`, async () => {
    const ledger = await readLedger(company);
    const at = nowStamp();
    // A refused attempt that repeats is one entry, not a flood: the same words within the same minute are written once.
    if (once && ledger.audit.some((item) => item.text === text && item.at === at)) return;
    const entry = { id: `door-${at}-${ledger.audit.length}`, at, actor: tone === "alert" ? "Security" : "Chairman", text, tone };
    await writeLedger({ ...ledger, audit: sealTrail([entry, ...ledger.audit]) }, company);
  });
}

export async function finishSignIn(
  token: string | null,
  digits: string,
): Promise<{ error: string; locked?: boolean } | { person: { id: string; name: string; role: Role }; cookies: string[]; note?: string } | { step: "face" | "face-setup"; canSkip: boolean; cookies: string[]; note?: string }> {
  const wait = openBody<Wait>("wait", token);
  if (!wait || (wait.kind !== "setup" && wait.kind !== "factor")) return { error: "Enter your code again, then the six numbers." };
  const scope = wait.id === "owner" ? "home" : (await heldCompany(wait.co || "home"));
  if (!scope) return { error: "That company is not on this door." };
  const person = await personById(wait.id, scope);
  if (!person) return { error: "That person is not on the door." };
  let note: string | undefined;
  if (wait.kind === "setup") {
    const refused = await exclusive(`factors:${scope}`, async (): Promise<{ error: string; locked?: boolean } | null> => {
      const left = await lockedFor("factor", person.id, "", scope);
      if (left > 0) return { error: tooMany(left), locked: true };
      let offset = 0;
      if (!totpMatches(wait.secret, digits)) {
        // A phone with a wrong clock or time zone makes numbers that are right for the key and wrong for the time.
        // The person has already given the right code, and the numbers prove they hold this key, so accept it and remember
        // how far out the phone is. Sign-in then allows for that offset (and for the phone being corrected later).
        const skew = clockSkew(wait.secret, digits);
        if (skew !== null && Math.abs(skew) >= 2 && Math.abs(skew) <= MAX_CLOCK_STEPS) {
          offset = skew;
          const seconds = Math.abs(skew) * 30;
          const span = seconds >= 5400 ? `${Math.round(seconds / 360) / 10} hours` : `${Math.round(seconds / 60)} minutes`;
          note = `Your phone's clock is about ${span} ${skew > 0 ? "ahead of" : "behind"} the real time. Oasward has allowed for it. Turn on automatic date and time on the phone when you can.`;
        } else {
          await missed("factor", person.id, "", scope);
          if (skew === null && /^\d{6}$/.test(digits.replace(/\s/g, ""))) {
            return { error: "Those six numbers do not match the key. The app may hold a different key: delete the Oasward entry in the app, then scan or paste the key shown on this screen again." };
          }
          return { error: "Those six numbers do not match the key. Wait for the next ones on your phone." };
        }
      }
      await forgiven("factor", person.id, "", scope);
      const factors = await readFactors(scope);
      factors[person.id] = offset ? { secret: wait.secret, backup: wait.backup, offset } : { secret: wait.secret, backup: wait.backup };
      await writeFactors(factors, scope);
      return null;
    });
    if (refused) return refused;
  } else {
    const refused = await exclusive(`factors:${scope}`, async (): Promise<{ error: string; locked?: boolean } | null> => {
      const factors = await readFactors(scope);
      const factor = factors[person.id];
      if (!factor) return { error: "Set up the phone first." };
      const left = await lockedFor("factor", person.id, "", scope);
      if (left > 0) return { error: tooMany(left), locked: true };
      const six = await acceptSix(factor, digits);
    if (six === "replayed") return { error: SIX_REPLAYED };
    if (six === "unavailable") return { error: SIX_UNAVAILABLE };
    if (six === "no") {
        const index = factor.backup.findIndex((hash) => codeMatches(hash, digits));
        if (index < 0) {
          await missed("factor", person.id, "", scope);
          return { error: "Those numbers are wrong." };
        }
        factor.backup.splice(index, 1);
        factors[person.id] = factor;
        await writeFactors(factors, scope);
      }
      await forgiven("factor", person.id, "", scope);
      return null;
    });
    if (refused) return refused;
  }
  if (person.id === "owner") {
    const keys = await readKeys();
    const step = keys.some((key) => key.person === person.id) ? "face" : "face-setup";
    const held = sealBody("wait", { id: person.id, kind: step, co: "home" }, 10 * 60 * 1000);
    return { step, canSkip: false, cookies: [waitCookie(held)], note };
  }
  return { person, cookies: [setCookie(await issueSeat(person.id, scope)), clearWait()], note };
}

/** The six numbers again. A sign-in cookie is not enough to move where a red bill is sent. */
export async function confirmOwnerPhone(digits: string): Promise<{ error: string; locked?: boolean } | { ok: true }> {
  return exclusive("factors:home", async () => {
    const left = await lockedFor("alert", "owner", "", "home");
    if (left > 0) return { error: tooMany(left), locked: true };
    const factors = await readFactors("home");
    const factor = factors.owner;
    if (!factor) return { error: "Set up the six numbers on your phone first. A stolen sign-in cannot change where alerts go." };
    const six = await acceptSix(factor, digits);
    if (six === "replayed") return { error: SIX_REPLAYED };
    if (six === "unavailable") return { error: SIX_UNAVAILABLE };
    if (six === "no") {
      const index = factor.backup.findIndex((hash) => codeMatches(hash, digits));
      if (index < 0) {
        await missed("alert", "owner", "", "home");
        return { error: "Those six numbers do not match. The alert was not changed." };
      }
      factor.backup.splice(index, 1);
      factors.owner = factor;
      await writeFactors(factors, "home");
    }
    await forgiven("alert", "owner", "", "home");
    return { ok: true };
  });
}

/** Verifies the active owner's own factor: the group owner's home factor, or the subsidiary CEO's company factor. */
/** The strike bucket for turning the payment freeze ON. It is separate from "alert", which the bank, support-access, held-payment and unfreeze proofs share, so wrong tries on those cannot lock the freeze. */
export const FREEZE_STEP = "freeze";

export async function confirmCompanyOwnerPhone(request: Request, digits: string, step: string = "alert"): Promise<{ error: string; locked?: boolean } | { ok: true }> {
  const person = await liveSeat(readCookie(request));
  if (!person) return { error: "Sign in as yourself." };
  if (!isCompanyOwner(person)) return { error: "Only this company's owner can approve this action." };
  const scope = person.id === "owner" ? "home" : person.company;
  return exclusive(`factors:${scope}`, async () => {
    const source = clientSource(request);
    const left = await lockedFor(step, person.id, source, scope);
    if (left > 0) return { error: tooMany(left), locked: true };
    const factors = await readFactors(scope);
    const factor = factors[person.id];
    if (!factor) return { error: "Set up the six numbers for this owner account first." };
    const six = await acceptSix(factor, digits);
    if (six === "replayed") return { error: SIX_REPLAYED };
    if (six === "unavailable") return { error: SIX_UNAVAILABLE };
    if (six === "no") {
      const index = factor.backup.findIndex((hash) => codeMatches(hash, digits));
      if (index < 0) {
        await missed(step, person.id, source, scope);
        return { error: "Those six numbers do not match. Nothing was changed." };
      }
      factor.backup.splice(index, 1);
      factors[person.id] = factor;
      await writeFactors(factors, scope);
    }
    await forgiven(step, person.id, source, scope);
    return { ok: true };
  });
}

async function readCodes(company = "home"): Promise<Record<string, string>> {
  return readSealed(scopePath(CODES, company), {} as Record<string, string>);
}

async function writeCodes(codes: Record<string, string>, company = "home"): Promise<void> {
  await writeSealed(scopePath(CODES, company), codes);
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
  void request;
  const url = new URL(siteOrigin());
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("MAVREN_ORIGIN must start with https.");
  }
  return { origin: url.origin, rpID: url.hostname };
}

/** A browser on another site sends Origin or Sec-Fetch-Site. Same-origin calls do not. */
export function crossSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (origin !== relyingParty(request).origin) return true;
    } catch {
      return true;
    }
  }
  const site = (request.headers.get("sec-fetch-site") || "").toLowerCase();
  return site === "cross-site" || site === "same-site";
}

export function refuseCrossSite(request: Request): Response | null {
  if (!crossSite(request)) return null;
  return Response.json({ error: `Open ${BRAND} on its own address.` }, { status: 403 });
}

function toBytes(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

/** How long a used challenge is remembered. Longer than the ten minutes a challenge cookie lives, so a used one cannot come back. */
const CHALLENGE_MEMORY_MS = 20 * 60 * 1000;

/**
 * A face or fingerprint challenge may be answered once. The challenge rides in a sealed cookie that stays valid for ten minutes,
 * so without this a captured cookie and answer could be sent again. The first caller to present a challenge gets true, whether
 * or not its answer then verifies; everyone after, however close behind, gets false. A store that cannot be read throws, so the
 * request fails closed rather than skipping the check.
 */
export async function consumeChallenge(challenge: string, now = Date.now()): Promise<boolean> {
  const mark = createHash("sha256").update(challenge).digest("base64url").slice(0, 32);
  return exclusive("challenges", async () => {
    const stored = await readSealed<Record<string, number>>(CHALLENGES, {});
    const live: Record<string, number> = {};
    if (stored && typeof stored === "object") for (const [key, at] of Object.entries(stored)) if (typeof at === "number" && now - at < CHALLENGE_MEMORY_MS) live[key] = at;
    if (live[mark] !== undefined) return false;
    live[mark] = now;
    await writeSealed(CHALLENGES, live);
    return true;
  });
}

/** A passkey's use counter must move forward. Passkeys that never count (always zero) stay allowed. A counter that went back means a cloned key. */
export function counterMoved(stored: number, next: number): boolean {
  if (!Number.isFinite(stored) || !Number.isFinite(next)) return false;
  if (stored === 0 && next === 0) return true;
  return next > stored;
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
    // Skip no longer exists. canSkip stays in the answer, always false, so an older screen cannot show the button.
    return { step: "face-setup", options, cookie, canSkip: false };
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

/** The setup key held on the server, when there is one. It is never created or changed here. */
function setupKeyMatches(given: string): boolean {
  const want = (process.env.MAVREN_SETUP_TOKEN ?? "").trim();
  return want.length > 0 && checkSetupKey(want, given, true) === null;
}

type ProofKind = "setup-key" | "spare-code";

/** Which kind of second proof this is, or null when it is neither. The setup key is checked first. Nothing is used up here. */
async function enrolmentProofKind(proof: string): Promise<ProofKind | null> {
  const given = proof.trim();
  if (!given) return null;
  if (setupKeyMatches(given)) return "setup-key";
  const factor = (await readFactors("home")).owner;
  return factor?.backup.some((hash) => codeMatches(hash, given)) ? "spare-code" : null;
}

const ALREADY_REGISTERED = "The owner's device is already registered. Sign in with it, or use the recovery route.";
const ENROL_PROOF_NEEDED = "To register the first device, also enter one unused spare code from your paper, or the setup key.";
const SPARE_NOT_CONFIRMED =
  "Your device is registered. The spare code you typed could not be confirmed as used up. Treat that spare code as used: cross it off your paper and do not rely on it. Replace your spare codes the next time you set up the phone.";

type SpareOutcome = { confirmed: true } | { confirmed: false; reason: "missing" | "conflict" | "failed" };

/**
 * Removes the spare code that served as proof, AFTER the first device is stored. It never throws and never undoes the device. A conflict with another change
 * to the factors record is retried on fresh data (three tries). If the code is no longer there, or removal cannot be confirmed for any other reason, the answer
 * says so: the caller tells the owner to treat that code as used, and a warning and an audit entry are written. Neither carries the code.
 */
export async function useUpSpareCode(proof: string): Promise<SpareOutcome> {  // exported only so tests can drive each failure
  const given = proof.trim();
  let reason: "missing" | "conflict" | "failed" = "conflict";
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const factors = await readFactors("home");
      const factor = factors.owner;
      const index = factor ? factor.backup.findIndex((hash) => codeMatches(hash, given)) : -1;
      if (!factor || index < 0) {
        reason = "missing";
        break;
      }
      factor.backup.splice(index, 1);
      factors.owner = factor;
      try {
        await writeFactors(factors, "home");
        return { confirmed: true };
      } catch (error) {
        if (!(error instanceof ConflictError)) {
          reason = "failed";
          break;
        }
      }
    }
  } catch {
    reason = "failed";
  }
  console.warn(JSON.stringify({ event: "enrolment_spare_code_not_confirmed", reason }));
  await recordInAudit(
    "The owner's first device was registered, but the spare code used as proof could not be confirmed as used up. Treat that spare code as used and replace the spare codes.",
    "home",
    "alert",
  ).catch(() => console.warn(JSON.stringify({ event: "enrolment_spare_code_audit_failed" })));
  return { confirmed: false, reason };
}

export async function faceCheck(
  request: Request,
  response: RegistrationResponseJSON | AuthenticationResponseJSON,
  home: boolean,
  skip = false,
  proof = "",
): Promise<{ error: string; locked?: boolean } | { person: { id: string; name: string; role: Role }; cookies: string[]; notice?: string }> {
  const wait = openBody<Wait>("wait", readWait(request));
  // The pass from the six numbers carries no face challenge yet. Only a real face check needs one, so skip must not.
  if (!wait || (wait.kind !== "face" && wait.kind !== "face-setup") || (!skip && !wait.challenge)) return { error: "Start the face check again." };
  // There is no way past the device any more, in any mode. The owner code and six numbers open the door to this step, not through it.
  // Older phones that cannot check a face or fingerprint (MAVREN_DEVICE_CHECK=relaxed) must still answer with the passkey registered for the owner;
  // relaxed only stops the server from insisting that the passkey also checked the person.
  if (skip) return { error: "This door needs the owner's registered device. Skipping is not possible. Use the registered device, or the recovery route." };
  const person = personFrom("owner");
  if (!person) return { error: "The owner is not on the door." };
  const { origin, rpID } = relyingParty(request);
  const challenge = wait.challenge;
  if (!challenge || wait.id !== "owner") return { error: "Start the face check again." };
  // One answer per challenge. A replayed cookie and answer, or two sent at once, find it already used.
  if (wait.kind === "face-setup") {
    // The first passkey decides who the owner is from then on. The owner code and the six numbers are not enough to register it: someone who
    // stole both would otherwise register their own device and take the seat. An independent proof is needed as well (see enrolmentProof).
    if ((await readKeys()).some((key) => key.person === "owner")) {
      return { error: ALREADY_REGISTERED };
    }
    const left = await lockedFor("enrol", "owner");
    if (left > 0) return { error: tooMany(left), locked: true };
    if (!(await enrolmentProofKind(proof))) {
      await missed("enrol", "owner");
      await recordInAudit("A first-device registration for the owner was refused: the paper spare code or setup key was missing or wrong.");
      return { error: ENROL_PROOF_NEEDED };
    }
  }
  if (!(await consumeChallenge(challenge))) return { error: "Start the face check again." };
  let noticeAfterRegistration: string | undefined;
  if (wait.kind === "face-setup") {
    const verified = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: strictDevice(),
    }).catch(() => null);
    if (!verified?.verified || (strictDevice() && !verified.registrationInfo.userVerified)) return { error: "This device did not check your face or fingerprint." };
    if (!verified.registrationInfo.userVerified) console.warn(JSON.stringify({ event: "passkey_registered_without_user_verification", purpose: "face-setup" }));
    const credential = verified.registrationInfo.credential;
    // The key is written FIRST, and the write is a compare-and-set in the shared database: it names the version of the keys record that was read
    // (or "no record yet") and the database refuses it if any other server has written that record since. So of any number of servers, in any
    // number of processes, registering at once, the database lets exactly one write through. exclusive() only orders requests inside this one
    // process; it is not what makes this safe. The spare code is used up AFTER the key is stored, so a request that loses the race, fails the
    // face check, or hits any error before this point has not used one up.
    let spareNotice: string | undefined;
    const refused = await exclusive("factors:home", async (): Promise<{ error: string } | null> => {
      const keys = await readKeys();
      if (keys.some((key) => key.person === "owner")) return { error: ALREADY_REGISTERED };
      const kind = await enrolmentProofKind(proof);
      if (!kind) return { error: ENROL_PROOF_NEEDED };
      keys.push({
        person: "owner",
        id: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        home,
      });
      try {
        await writeKeys(keys);
      } catch (error) {
        if (error instanceof ConflictError) return { error: ALREADY_REGISTERED };
        throw error;
      }
      // From here the device IS registered. Nothing below may turn that into a failure or take the device back.
      if (kind === "spare-code") {
        const outcome = await useUpSpareCode(proof);
        if (!outcome.confirmed) spareNotice = SPARE_NOT_CONFIRMED;
      }
      return null;
    });
    if (refused) return refused;
    noticeAfterRegistration = spareNotice;
    try {
      await forgiven("enrol", "owner");
      await recordInAudit("The owner's first device was registered, with a spare code or the setup key as the second proof.");
    } catch {
      console.warn(JSON.stringify({ event: "enrolment_followup_failed" }));
    }
  } else {
    const keys = await readKeys();
    const key = keys.find((item) => item.person === "owner" && item.id === (response as AuthenticationResponseJSON).id);
    if (!key) return { error: "This device is not the one you registered." };
    const verified = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: strictDevice(),
      credential: { id: key.id, publicKey: toBytes(key.publicKey), counter: key.counter },
    }).catch(() => null);
    if (!verified?.verified || (strictDevice() && !verified.authenticationInfo.userVerified)) return { error: "This device did not check your face or fingerprint." };
    if (!verified.authenticationInfo.userVerified) console.warn(JSON.stringify({ event: "passkey_used_without_user_verification", purpose: "face" }));
    if (!counterMoved(key.counter, verified.authenticationInfo.newCounter)) {
      console.warn(JSON.stringify({ event: "passkey_counter_rollback", purpose: "face" }));
      return { error: "This device did not check your face or fingerprint." };
    }
    key.counter = verified.authenticationInfo.newCounter;
    await writeKeys(keys);
  }
  return { person, cookies: [setCookie(await issueSeat(person.id)), clearWait()], ...(noticeAfterRegistration ? { notice: noticeAfterRegistration } : {}) };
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
  if (!wait || wait.kind !== "recover" || !wait.challenge || wait.id !== "owner") return { error: "Start again from a device you still have." };
  if (!(await consumeChallenge(wait.challenge))) return { error: "Start again from a device you still have." };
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
  if (!counterMoved(key.counter, verified.authenticationInfo.newCounter)) {
    console.warn(JSON.stringify({ event: "passkey_counter_rollback", purpose: "recover" }));
    return { error: "This device did not check your face or fingerprint." };
  }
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
    // Every sign-in made before this reset ends now. The person who reset it signs in again with the new code.
    await bumpGen("owner");
    await recordInAudit("The owner reset his code from a device he holds, with a spare code. Every earlier sign-in was ended.");
    const secret = randomSecret();
    const backups = Array.from({ length: 8 }, () => strongSpareCode());
    delete fresh.owner;
    await writeFactors(fresh);
    const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "setup", secret, backup: backups.map(hashSpare) }, 10 * 60 * 1000));
    return { step: "setup" as const, secret, backups, cookie };
  });
}

export async function awayOptions(request: Request): Promise<{ error: string } | { options: unknown; cookie: string }> {
  const person = await liveSeat(readCookie(request));
  if (!isOwner(person)) return { error: "Only the owner can add the device kept away from the house." };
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

export async function awaySave(request: Request, response: RegistrationResponseJSON): Promise<{ error: string } | { ok: true; cookie: string; seat?: string }> {
  const person = await liveSeat(readCookie(request));
  if (!isOwner(person)) return { error: "Only the owner can add the device kept away from the house." };
  const held = openBody<{ id: string; challenge?: string }>("away", readCookie(request, AWAY));
  if (!held?.challenge || held.id !== "owner") return { error: "Start again on the device that is kept away from the house." };
  if (!(await consumeChallenge(held.challenge))) return { error: "Start again on the device that is kept away from the house." };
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
  const before = await readKeys();
  const replaced = before.some((key) => key.person === "owner" && key.away);
  const keys = before.filter((key) => !(key.person === "owner" && key.away));
  keys.push({
    person: "owner",
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    home: false,
    away: true,
  });
  await writeKeys(keys);
  const clear = `${AWAY}=; ${cookieTail()}; Max-Age=0`;
  if (!replaced) return { ok: true, cookie: clear };
  // A device was replaced. Every other sign-in ends, including one made from the old device. This sign-in continues on a fresh seat.
  await bumpGen("owner");
  await recordInAudit("The device kept away from the house was replaced. Every other sign-in was ended.");
  return { ok: true, cookie: clear, seat: setCookie(await issueSeat("owner")) };
}

export async function readLedger(forced?: string): Promise<Ledger> {
  const group = await readGroup();
  const open = forced && companyIdOk(forced) ? forced : group.open;
  if (open !== "home") return (await readPacked(open)).ledger;
  return (await quietHome()).ledger;
}

export async function writeLedger(ledger: Ledger, forced?: string): Promise<void> {
  const group = await readGroup();
  const open = forced && companyIdOk(forced) ? forced : group.open;
  if (open === "home") {
    await writeSealed(FILE, ledger);
    return;
  }
  await savePacked(open, { ledger });
}

export function forPerson(ledger: Ledger, role: Role): Ledger {
  const next = { ...ledger, role };
  if (role !== "counter") return next;
  const proofs: Ledger["proofs"] = {};
  for (const [id, proof] of Object.entries(ledger.proofs)) {
    proofs[id] = { at: proof.at, by: proof.by, enteredBy: proof.enteredBy };
  }
  const { measured, billAt, ...rest } = next;
  void measured;
  void billAt;
  return { ...rest, proofs };
}

export function acceptLedger(prev: Ledger, next: Ledger, role: Role, who = ""): { ok: Ledger } | { error: string } {
  try {
    const result = authorChange(prev, next, role, nowStamp(), who);
    if ("error" in result) return result;
    return { ok: { ...result.ok, audit: sealTrail(result.ok.audit) } };
  } catch {
    return { error: "That change is not a bill this company has." };
  }
}

/** The stored records a support report may name. Names only, never contents. */
/** Uploaded documents (bank letters, quotations, invoices, counts). Sealed like every other record, one file each, under the company that owns them. */
export type Document = { name: string; mime: string; data: string };
const documentFile = (company: string, id: string) => scopePath(path.join(path.dirname(FILE), `doc-${id}.json`), company);
export async function writeDocument(company: string, id: string, doc: Document): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error("bad document id");
  await writeSealed(documentFile(company, id), doc);
}
export async function readDocument(company: string, id: string): Promise<Document | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return readSealed<Document | null>(documentFile(company, id), null);
}

export const RECORD_FILES: Record<string, string> = { ledger: FILE, company: COMPANY, group: GROUP, codes: CODES, factors: FACTORS, strikes: STRIKES, generations: GENS, sources: KNOWN };

/** Whether one stored record is there and opens with the current keys. Says nothing about what is in it. */
export async function recordStatus(file: string): Promise<"missing" | "not sealed" | "opens v1" | "opens v2" | "cannot open"> {
  try {
    const raw = await store().get(file);
    if (raw === null) return "missing";
    if (!isSealed(raw)) return "not sealed";
    await openRecord(raw, file);
    return raw.startsWith("v2.") ? "opens v2" : "opens v1";
  } catch {
    return "cannot open";
  }
}


// ---- Owner recovery key -------------------------------------------------------------------------------------------
// For the owner who has lost every device and every spare code. The owner makes one long key while signed in and keeps it
// on paper, away from the house. Only its hash is stored. The key never opens the seat at once: it starts a wait (72 hours
// unless the server sets more). During the wait the owner is told, and any sign-in the owner still has can cancel it.
// After the wait, the same key plus a new code takes the seat: the old six-numbers factor, every registered device and every
// open sign-in are removed, the key is used up, and the owner sets up a new phone and a new device as on the first day.

type RecoveryBook = {
  key?: { hash: string; madeAt: string };
  waiting?: { startedAt: string; readyAt: string };
};

const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const KEY_LENGTH = 25;
const RECOVERY_MIN_HOURS = 72;
const RECOVERY_DEFAULT_HOURS = 72;

function recoveryWaitMs(): number {
  const asked = Number(process.env.MAVREN_RECOVERY_WAIT_HOURS);
  const hours = Number.isFinite(asked) && asked > 0 ? Math.max(RECOVERY_MIN_HOURS, asked) : RECOVERY_DEFAULT_HOURS;
  return hours * 60 * 60 * 1000;
}

function cleanRecoveryKey(text: string): string | null {
  const plain = String(text ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return plain.length === KEY_LENGTH && [...plain].every((ch) => KEY_ALPHABET.includes(ch)) ? plain : null;
}

function newRecoveryKey(): string {
  const bytes = randomBytes(KEY_LENGTH);
  const plain = Array.from(bytes, (byte: number) => KEY_ALPHABET[byte & 31]).join("");
  return plain.match(/.{5}/g)!.join("-");
}

async function readRecovery(): Promise<RecoveryBook> {
  return readSealed<RecoveryBook>(RECOVERY, {});
}

async function writeRecovery(book: RecoveryBook): Promise<void> {
  await writeSealed(RECOVERY, book);
}

function keyMatches(book: RecoveryBook, plain: string): boolean {
  return Boolean(book.key) && codeMatches(book.key!.hash, plain);
}

export type RecoveryView = { hasKey: boolean; madeAt: string | null; waiting: { startedAt: string; readyAt: string } | null };

/**
 * A refused recovery attempt goes into the sealed audit trail, with no key, code or address in the words. The same words are written
 * once a day, so guessing cannot flood the record. A failure to write never changes the refusal the person sees.
 */
async function noteRefusedRecovery(what: string, reason = "refused"): Promise<void> {
  await recordInAudit(`Refused: ${what}.`, "home", "alert", true).catch(() => undefined);
  // Also kept in the company's permanent security record when the core database is in use. A failure there never changes the refusal.
  await import("./seatrefusal.server").then((m) => m.recordRecoveryRefusal(reason)).catch(() => undefined);
}

/** Written when a message about the owner's own seat reached nobody, so the owner finds out the next time they open Oasward. */
export async function noteOwnerNotReached(why: string): Promise<void> {
  await recordInAudit(`The owner could not be told about a recovery step: ${why}. Open Oasward and check recovery.`, "home", "alert", true).catch(() => undefined);
}

/** What the signed-in owner is shown: whether a key exists, and whether someone has started a recovery. Never the key. */
export async function recoveryView(request: Request): Promise<{ error: string } | RecoveryView> {
  const person = await liveSeat(readCookie(request));
  if (!isOwner(person)) {
    await noteRefusedRecovery(person ? `a ${person.role} seat tried to look at owner recovery` : "someone who was not signed in tried to look at owner recovery");
    return { error: "Only the owner can see this." };
  }
  const book = await readRecovery();
  return { hasKey: Boolean(book.key), madeAt: book.key?.madeAt ?? null, waiting: book.waiting ?? null };
}

/**
 * Makes or replaces the recovery key. Needs the owner signed in AND the owner's code typed again, so a borrowed open phone
 * cannot plant a key it knows. The key is returned once and cannot be read back. A new key cancels any recovery that was waiting.
 */
export function makeRecoveryKey(request: Request, code: string): Promise<{ error: string; locked?: boolean } | { key: string }> {
  return exclusive("attempt:recovery-key", async () => {
    const person = await liveSeat(readCookie(request));
    if (!isOwner(person)) {
      await noteRefusedRecovery(person ? `a ${person.role} seat tried to make the owner recovery key` : "someone who was not signed in tried to make the owner recovery key");
      return { error: "Only the owner can make the recovery key." };
    }
    const source = clientSource(request);
    const left = await lockedFor("recoverykey", "owner", source);
    if (left > 0) return { error: tooMany(left), locked: true };
    const codes = await readCodes();
    if (!codes.owner || !codeOk(codes.owner, code)) {
      await missed("recoverykey", "owner", source);
      await noteRefusedRecovery("the owner code was typed wrongly when making a recovery key");
      return { error: "Type the owner code again. That one does not match." };
    }
    await forgiven("recoverykey", "owner", source);
    const key = newRecoveryKey();
    const book = await readRecovery();
    const replaced = Boolean(book.key);
    await writeRecovery({ key: { hash: hashCode(key.replace(/-/g, "")), madeAt: new Date().toISOString() } });
    await recordInAudit(replaced ? "The owner made a new recovery key. The old one stopped working." : "The owner made the recovery key.");
    return { key };
  });
}

/**
 * Starts the wait. Needs no sign-in, only the key. A wrong key is counted against the address it came from and answered the
 * same way whether or not a key exists. Starting twice does not move the date.
 */
export function startRecovery(keyText: string, source: string, now = Date.now()): Promise<{ error: string; locked?: boolean } | { readyAt: string; startedAt: string }> {
  return exclusive("attempt:recovery", async () => {
    const left = await lockedFor("recovery", "owner", source);
    if (left > 0) return { error: tooMany(left), locked: true };
    const plain = cleanRecoveryKey(keyText);
    const book = await readRecovery();
    if (!plain || !keyMatches(book, plain)) {
      await missed("recovery", "owner", source);
      await noteRefusedRecovery("a wrong recovery key was tried");
      return { error: "That recovery key does not open anything." };
    }
    await forgiven("recovery", "owner", source);
    if (!book.waiting) {
      book.waiting = { startedAt: new Date(now).toISOString(), readyAt: new Date(now + recoveryWaitMs()).toISOString() };
      await writeRecovery(book);
      await recordInAudit(`Someone used the recovery key. The owner seat can be taken after ${book.waiting.readyAt.replace("T", " ").slice(0, 16)} UTC unless the owner cancels it.`);
    }
    return { startedAt: book.waiting.startedAt, readyAt: book.waiting.readyAt };
  });
}

/** Any owner sign-in that still works can stop a waiting recovery. The key stays valid; make a new one if it may have leaked. */
export function cancelRecovery(request: Request): Promise<{ error: string } | { ok: true }> {
  return exclusive("attempt:recovery", async () => {
    const person = await liveSeat(readCookie(request));
    if (!isOwner(person)) {
      await noteRefusedRecovery(person ? `a ${person.role} seat tried to cancel an owner recovery` : "someone who was not signed in tried to cancel an owner recovery");
      return { error: "Only the owner can cancel a recovery." };
    }
    const book = await readRecovery();
    if (!book.waiting) return { error: "No recovery is waiting." };
    delete book.waiting;
    await writeRecovery(book);
    await recordInAudit("The owner cancelled a recovery that was waiting. If the key may have been seen, make a new one.");
    return { ok: true };
  });
}

/**
 * After the wait, with the same key and a new code. The seat is taken over: the old six-numbers factor, every registered
 * device and every sign-in already open are removed, the code is replaced, and the key is used up. The result is the same
 * "set up a new phone" step as after the spare-code reset.
 */
export function completeRecovery(
  keyText: string,
  nextCode: string,
  source: string,
  now = Date.now(),
): Promise<{ error: string; locked?: boolean } | { step: "setup"; secret: string; backups: string[]; cookie: string }> {
  return exclusive("attempt:recovery", async () => {
    const left = await lockedFor("recovery", "owner", source);
    if (left > 0) {
      await noteRefusedRecovery("a recovery completion was tried while the address was locked", "recovery_locked");
      return { error: tooMany(left), locked: true };
    }
    const plain = cleanRecoveryKey(keyText);
    const book = await readRecovery();
    if (!plain || !keyMatches(book, plain)) {
      await missed("recovery", "owner", source);
      await noteRefusedRecovery("a wrong recovery key was used to complete a recovery", "recovery_key_wrong");
      return { error: "That recovery key does not open anything." };
    }
    if (!book.waiting) {
      await noteRefusedRecovery("a recovery was completed before it was started", "recovery_not_started");
      return { error: "Start the recovery first. It opens after the waiting time." };
    }
    const readyAt = Date.parse(book.waiting.readyAt);
    if (now < readyAt) {
      await noteRefusedRecovery("a recovery was completed before the waiting time ended", "recovery_wait_not_over");
      return { error: `The waiting time is not over. It ends after ${book.waiting.readyAt.replace("T", " ").slice(0, 16)} UTC.` };
    }
    const weak = codeProblem("owner", nextCode.trim());
    if (weak) {
      await noteRefusedRecovery("a recovery completion was refused because the new owner code was too weak", "recovery_code_weak");
      return { error: weak };
    }
    await forgiven("recovery", "owner", source);
    await exclusive("factors", async () => {
      const factors = await readFactors();
      delete factors.owner;
      await writeFactors(factors);
    });
    await writeKeys((await readKeys()).filter((key) => key.person !== "owner"));
    await saveCode("owner", nextCode.trim());
    await bumpGen("owner");
    await forgetSources("owner", "home");
    await writeRecovery({});
    await recordInAudit("The owner seat was taken back with the recovery key. Every old device and sign-in was removed.");
    const secret = randomSecret();
    const backups = Array.from({ length: 8 }, () => strongSpareCode());
    const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "setup", secret, backup: backups.map(hashSpare) }, 10 * 60 * 1000));
    return { step: "setup" as const, secret, backups, cookie };
  });
}

// ---- Company registration -----------------------------------------------------------------------------------------
// A company does not join because someone found the website. The owner of this install makes a single-use invitation for one
// named company and one named contact. The invitation is a long key that is shown once and stored only as a hash. The person
// it was meant for uses it, with the same contact and the company's name and registration number, and the company becomes
// "pending". Nothing opens until the owner approves it, typing the owner code again. Only an approved registration can be
// turned into a company on this install. Every step adds a line to the audit trail, and the owner is told.

export type RegistrationStatus = "invited" | "pending" | "approved" | "rejected" | "revoked" | "live";

type Registration = {
  id: string;
  company: string;
  ceoName: string;
  contact: string;
  inviteHash: string;
  madeAt: string;
  expiresAt: string;
  status: RegistrationStatus;
  sent?: { ceoName: string; contact: string; rc: string; at: string };
  /** The chief executive's own sign-in code, hashed. The owner of the install never sees it. It moves to the company when the company starts, and is cleared here. */
  ceoCode?: string;
  decidedAt?: string;
  note?: string;
  companyId?: string;
};

type RegistryBook = { items: Registration[] };

export type RegistrationRow = Omit<Registration, "inviteHash">;

const REGISTRY = path.join(process.cwd(), "data", "registry.json");
const INVITE_LENGTH = 15;
const INVITE_DAYS = 14;
const REGISTRY_CAP = 500;
const LIVE_STATES: RegistrationStatus[] = ["invited", "pending", "approved", "live"];
const STATUSES: RegistrationStatus[] = ["invited", "pending", "approved", "rejected", "revoked", "live"];

/** Companies are added only from an approved registration, unless the server says OASWARD_REGISTRY=open (practice and tests). */
export function registryRequired(): boolean {
  return process.env.OASWARD_REGISTRY !== "open";
}

function nameKey(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function cleanCompanyName(text: unknown): string {
  return typeof text === "string" ? text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

function cleanPersonName(text: unknown): string {
  return typeof text === "string" ? text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) : "";
}

/** An email in lower case, or a phone as digits with the Nigerian 0 swapped for 234. Anything else is not a contact. */
export function normalContact(text: unknown): string | null {
  const raw = typeof text === "string" ? text.trim() : "";
  if (raw.includes("@")) {
    const email = raw.toLowerCase();
    return /^[^\s@]{1,64}@[^\s@]{1,120}\.[^\s@]{2,}$/.test(email) ? email : null;
  }
  let digits = raw.replace(/[^0-9]/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = `234${digits.slice(1)}`;
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

/** A Corporate Affairs Commission number such as RC 1234567, BN 123456 or IT 12345. The number is kept, not trusted. */
export function normalRc(text: unknown): string | null {
  const raw = typeof text === "string" ? text.toUpperCase().replace(/[\s-]+/g, "") : "";
  return /^(RC|BN|IT)?\d{4,9}$/.test(raw) ? raw : null;
}

function cleanInviteCode(text: unknown): string | null {
  const plain = String(text ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return plain.length === INVITE_LENGTH && [...plain].every((ch) => KEY_ALPHABET.includes(ch)) ? plain : null;
}

function newInviteCode(): string {
  const bytes = randomBytes(INVITE_LENGTH);
  const plain = Array.from(bytes, (byte: number) => KEY_ALPHABET[byte & 31]).join("");
  return plain.match(/.{5}/g)!.join("-");
}

async function readRegistry(): Promise<RegistryBook> {
  const raw = await readSealed<Partial<RegistryBook> | null>(REGISTRY, null);
  const items: Registration[] = [];
  if (raw && Array.isArray(raw.items)) {
    for (const item of raw.items) {
      if (!item || typeof item !== "object") continue;
      const row = item as Registration;
      if (typeof row.id !== "string" || !/^rg-[a-f0-9]{8}$/.test(row.id)) continue;
      if (!STATUSES.includes(row.status)) continue;
      items.push(row);
    }
  }
  return { items: items.slice(0, REGISTRY_CAP) };
}

async function writeRegistry(book: RegistryBook): Promise<void> {
  await writeSealed(REGISTRY, book);
}

function publicRow(item: Registration): RegistrationRow {
  const { inviteHash: _hidden, ceoCode: _code, ...rest } = item;
  void _hidden;
  void _code;
  return rest;
}

async function registryOwner(request: Request): Promise<{ id: string } | null> {
  const person = await liveSeat(readCookie(request));
  return person && person.role === "chairman" && person.id === "owner" ? { id: person.id } : null;
}

/** Every registration, newest first, for the owner. The invitation key is never in it. */
export async function registryView(request: Request): Promise<{ error: string } | { items: RegistrationRow[]; required: boolean }> {
  if (!(await registryOwner(request))) return { error: "Only the owner of this install can see the registrations." };
  const book = await readRegistry();
  return { items: [...book.items].reverse().map(publicRow), required: registryRequired() };
}

/**
 * Makes one single-use invitation for one company and one contact. The key is returned once and cannot be read back.
 * The system does not send it. The owner gives it to the contact, who must use it with that same contact.
 */
export function makeInvite(
  request: Request,
  input: { company: unknown; ceoName: unknown; contact: unknown },
  now = Date.now(),
): Promise<{ error: string } | { id: string; code: string; expiresAt: string }> {
  return exclusive("attempt:registry", async () => {
    if (!(await registryOwner(request))) return { error: "Only the owner of this install can invite a company." };
    const company = cleanCompanyName(input.company);
    const ceoName = cleanPersonName(input.ceoName);
    const contact = normalContact(input.contact);
    if (company.length < 2) return { error: "Write the company's name." };
    if (company === PRACTICE_NAME) return { error: "That name belongs to the demonstration company. Write the real company." };
    if (ceoName.length < 2) return { error: "Write the chief executive's name." };
    if (!contact) return { error: "Write the chief executive's own email or phone number." };
    const book = await readRegistry();
    if (book.items.length >= REGISTRY_CAP) return { error: "The registry is full." };
    const key = nameKey(company);
    if (book.items.some((item) => LIVE_STATES.includes(item.status) && nameKey(item.company) === key)) {
      return { error: "That company already has an invitation or a registration." };
    }
    const group = await readGroup();
    if (group.companies.some((item) => nameKey(item.name) === key)) return { error: "That company is already on this install." };
    const code = newInviteCode();
    const row: Registration = {
      id: `rg-${randomBytes(4).toString("hex")}`,
      company,
      ceoName,
      contact,
      inviteHash: hashCode(code.replace(/-/g, "")),
      madeAt: new Date(now).toISOString(),
      expiresAt: new Date(now + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      status: "invited",
    };
    await writeRegistry({ items: [...book.items, row] });
    await recordInAudit(`An invitation was made for ${company}. The system did not send it. It works once and ends in ${INVITE_DAYS} days.`);
    return { id: row.id, code, expiresAt: row.expiresAt };
  });
}

/**
 * The person invited uses the key. No sign-in: they have none yet. The key, the contact and the company's name must all match,
 * and a wrong key or contact is answered the same way as an unknown or used key and counted against the address it came from.
 * The key works once. The company becomes pending and nothing else opens.
 */
export function redeemInvite(
  input: { code: unknown; company: unknown; ceoName: unknown; contact: unknown; rc: unknown; ceoCode?: unknown },
  source: string,
  now = Date.now(),
): Promise<{ error: string; locked?: boolean } | { ok: true; id: string; company: string }> {
  return exclusive("attempt:registry", async () => {
    const left = await lockedFor("invite", "registry", source);
    if (left > 0) return { error: tooMany(left), locked: true };
    const refusal = { error: "That invitation does not open anything. Ask for a new one." };
    const plain = cleanInviteCode(input.code);
    const contact = normalContact(input.contact);
    const book = await readRegistry();
    const item = plain ? book.items.find((row) => row.status === "invited" && row.inviteHash && codeMatches(row.inviteHash, plain)) : undefined;
    if (!item || !contact || Date.parse(item.expiresAt) < now || contact !== item.contact) {
      await missed("invite", "registry", source);
      return refusal;
    }
    if (nameKey(cleanCompanyName(input.company)) !== nameKey(item.company)) {
      return { error: "The company name does not match the invitation. Write it as it was given to you." };
    }
    const ceoName = cleanPersonName(input.ceoName);
    if (ceoName.length < 2) return { error: "Write your full name." };
    const rc = normalRc(input.rc);
    if (!rc) return { error: "Write the company's registration number from the Corporate Affairs Commission, for example RC 1234567." };
    const ceoCode = typeof input.ceoCode === "string" ? input.ceoCode.trim() : "";
    const weak = codeProblem("owner", ceoCode);
    if (weak) return { error: `Choose your own sign-in code. ${weak}` };
    await forgiven("invite", "registry", source);
    item.ceoCode = hashSecretCode(ceoCode);
    item.status = "pending";
    item.inviteHash = "";
    item.sent = { ceoName, contact, rc, at: new Date(now).toISOString() };
    await writeRegistry(book);
    await recordInAudit(`${item.company} used its invitation and is waiting for the owner. Registration number given: ${rc}. Nothing is open yet.`);
    return { ok: true, id: item.id, company: item.company };
  });
}

/**
 * The owner decides. Approving needs the owner code typed again, so a borrowed open phone cannot approve a company.
 * Rejecting and revoking need only the owner. An invitation that was never used can be revoked, so a lost key is dead.
 */
export function decideRegistration(
  request: Request,
  id: string,
  decision: "approve" | "reject" | "revoke",
  code: string,
  note: string,
  now = Date.now(),
): Promise<{ error: string; locked?: boolean } | { ok: true; status: RegistrationStatus; company: string }> {
  return exclusive("attempt:registry", async () => {
    if (!(await registryOwner(request))) return { error: "Only the owner of this install can decide a registration." };
    const book = await readRegistry();
    const item = book.items.find((row) => row.id === id);
    if (!item) return { error: "That registration is not on this install." };
    const why = cleanPersonName(note);
    if (decision === "approve") {
      if (item.status !== "pending") return { error: "Only a registration that has been used and is waiting can be approved." };
      const source = clientSource(request);
      const left = await lockedFor("registrydecide", "owner", source);
      if (left > 0) return { error: tooMany(left), locked: true };
      const codes = await readCodes();
      if (!codes.owner || !codeOk(codes.owner, code)) {
        await missed("registrydecide", "owner", source);
        return { error: "Type the owner code again. That one does not match." };
      }
      await forgiven("registrydecide", "owner", source);
      item.status = "approved";
    } else if (decision === "reject") {
      if (item.status !== "pending" && item.status !== "invited") return { error: "Only an invitation or a waiting registration can be rejected." };
      item.status = "rejected";
      item.inviteHash = "";
    } else {
      if (item.status === "live") return { error: "That company is already running. Close it from its own book." };
      if (item.status === "rejected" || item.status === "revoked") return { error: "That registration is already closed." };
      item.status = "revoked";
      item.inviteHash = "";
    }
    item.decidedAt = new Date(now).toISOString();
    if (why) item.note = why;
    await writeRegistry(book);
    const word = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "revoked";
    await recordInAudit(`The registration of ${item.company} was ${word} by the owner.`);
    return { ok: true, status: item.status, company: item.company };
  });
}

/** Turns an approved registration into a company on this install. Only the owner, only once, only from an approved registration. */
export function startRegisteredCompany(request: Request, id: string): Promise<{ error: string } | { ok: true; companyId: string; company: string; signIn: string }> {
  return exclusive("attempt:registry", async () => {
    if (!(await registryOwner(request))) return { error: "Only the owner of this install can start a company." };
    const book = await readRegistry();
    const item = book.items.find((row) => row.id === id);
    if (!item) return { error: "That registration is not on this install." };
    if (item.status === "live" || item.companyId) return { error: "That company was already started." };
    if (item.status !== "approved") return { error: "Only an approved registration can become a company." };
    if (!item.ceoCode) return { error: "This registration has no sign-in code from the chief executive. Reject it and invite the company again." };
    const added = await addCompany(item.company);
    if ("error" in added) return added;
    const group = await readGroup();
    const made = group.companies[group.companies.length - 1];
    if (!made || nameKey(made.name) !== nameKey(item.company)) return { error: "The company was added, but its number was not read back. Open the company list." };
    // The chief executive's seat is made with the code they chose themselves. It opens this company and no other.
    await exclusive(`codes:${made.id}`, async () => {
      const codes = await readCodes(made.id);
      codes[CEO_ID] = item.ceoCode as string;
      await writeCodes(codes, made.id);
    });
    item.ceoCode = "";
    item.status = "live";
    item.companyId = made.id;
    await writeRegistry(book);
    await recordInAudit(`${item.company} was started from its approved registration. The chief executive chose their own sign-in code. The owner of the install did not.`, made.id);
    await recordInAudit(`${item.company} was started from its approved registration.`);
    return { ok: true, companyId: made.id, company: item.company, signIn: `/?company=${made.id}` };
  });
}

// The flood guard gives the larger allowance only to a cookie that really verifies, never to any value that merely carries the name.
setSeatVerifier((request) => openBody("seat", readCookie(request)) !== null);
