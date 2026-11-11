import { createHmac, randomBytes, timingSafeEqual } from "crypto";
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
import { authorChange, initialLedger, todayStamp, type Ledger, type Role } from "./ledger";
import { afterMiss, tooMany, waitMs, type Strikes } from "./guard";
import { checkSecret, checkSetupKey } from "./secret";
import { hashCode, randomSecret, spareCode, totpMatches, codeMatches } from "./totp";
import { lockBox, newDataKey, openBox } from "./vault";

const SEAT = "mavren-seat";
const WAIT = "mavren-wait";
const AWAY = "mavren-away";
const FILE = path.join(process.cwd(), "data", "ledger.json");
const FACTORS = path.join(process.cwd(), "data", "factors.json");
const CODES = path.join(process.cwd(), "data", "codes.json");
const KEYS = path.join(process.cwd(), "data", "keys.json");
const STRIKES = path.join(process.cwd(), "data", "strikes.json");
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
  { id: "witness", name: "A witness", role: "witness" },
];

type Factor = { secret: string; backup: string[] };
type Wait =
  | { id: string; exp: number; kind: "factor" }
  | { id: string; exp: number; kind: "setup"; secret: string; backup: string[] }
  | { id: string; exp: number; kind: "face"; challenge?: string }
  | { id: string; exp: number; kind: "face-setup"; challenge?: string }
  | { id: string; exp: number; kind: "recover"; challenge?: string };

export async function doorState() {
  const codes = await readCodes();
  return {
    people: DOOR.map((person) => ({ id: person.id, name: person.name, hasCode: Boolean(codes[person.id]) })),
    needsOwnerCode: !codes.owner,
  };
}

export async function signIn(id: string, code: string): Promise<{ id: string; name: string; role: Role } | null> {
  const person = DOOR.find((item) => item.id === id);
  if (!person) return null;
  const codes = await readCodes();
  if (!codes[id] || codes[id] !== code) return null;
  return { id: person.id, name: person.name, role: person.role };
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
  return sealBody("seat", { id: personId }, 12 * 60 * 60 * 1000);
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
  return `HttpOnly; Path=/; SameSite=Lax${secure}`;
}

export function setCookie(token: string): string {
  return `${SEAT}=${encodeURIComponent(token)}; ${cookieTail()}; Max-Age=43200`;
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
  try {
    const key = await readFile(DATA_KEY);
    if (key.length !== 32) throw new Error("The record key does not open this file. Nothing was replaced.");
    return key;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("The record key")) throw error;
  }
  for (const file of [FILE, FACTORS, CODES, KEYS, STRIKES]) {
    try {
      const raw = await readFile(file, "utf8");
      if (raw.startsWith("v1.")) throw new Error("The record key is missing. Nothing was opened.");
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("The record key")) throw error;
    }
  }
  const key = newDataKey();
  await mkdir(path.dirname(DATA_KEY), { recursive: true });
  await writeFile(DATA_KEY, key, { mode: 0o600 });
  return key;
}

async function readSealed<T>(file: string, fallback: T): Promise<T> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return fallback;
  }
  if (!raw.startsWith("v1.")) return JSON.parse(raw) as T;
  const plain = openBox(raw, await dataKey());
  if (!plain) throw new Error("The record key does not open this file. Nothing was replaced.");
  return JSON.parse(plain) as T;
}

async function writeSealed(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, lockBox(JSON.stringify(value), await dataKey()), { mode: 0o600 });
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
  const book = await readSealed<StrikeBook>(STRIKES, {});
  book[`${step}:${id}`] = afterMiss(book[`${step}:${id}`], Date.now());
  await writeSealed(STRIKES, book);
}

async function forgiven(step: string, id: string): Promise<void> {
  const book = await readSealed<StrikeBook>(STRIKES, {});
  if (!(`${step}:${id}` in book)) return;
  delete book[`${step}:${id}`];
  await writeSealed(STRIKES, book);
}

export async function beginSignIn(id: string, code: string): Promise<{ error: string; locked?: boolean } | { step: "setup" | "factor"; secret?: string; backups?: string[]; cookie: string }> {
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

export async function claimOwner(code: string, setupKey: string): Promise<{ error: string; locked?: boolean } | { step: "setup" | "factor"; secret?: string; backups?: string[]; cookie: string }> {
  const codesNow = await readCodes();
  if (codesNow.owner) return { error: "The owner already has a code." };
  const left = await lockedFor("claim", "owner");
  if (left > 0) return { error: tooMany(left), locked: true };
  const refused = checkSetupKey(process.env.MAVREN_SETUP_TOKEN, setupKey, process.env.NODE_ENV === "production");
  if (refused) {
    if (process.env.MAVREN_SETUP_TOKEN) await missed("claim", "owner");
    return { error: refused };
  }
  const clean = code.trim();
  if (clean.length < 4) return { error: "The code needs at least four characters." };
  const codes = await readCodes();
  if (codes.owner) return { error: "The owner already has a code." };
  await forgiven("claim", "owner");
  codes.owner = clean;
  await writeCodes(codes);
  return beginSignIn("owner", clean);
}

export async function giveCode(request: Request, id: string, code: string): Promise<{ error: string } | { ok: true }> {
  const person = openSeal(readCookie(request));
  if (!person || person.role !== "chairman") return { error: "Only the owner can give a code." };
  if (!DOOR.some((item) => item.id === id)) return { error: "That person is not on the door." };
  const clean = code.trim();
  if (clean.length < 4) return { error: "The code needs at least four characters." };
  const codes = await readCodes();
  codes[id] = clean;
  await writeCodes(codes);
  return { ok: true };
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
    if (!totpMatches(wait.secret, digits)) return { error: "Those six numbers do not match the key. Wait for the next ones on your phone." };
    const factors = await readFactors();
    factors[person.id] = { secret: wait.secret, backup: wait.backup };
    await writeFactors(factors);
  } else {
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
  const url = new URL(request.url);
  return { origin: url.origin, rpID: url.hostname };
}

function toBytes(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

export async function faceOptions(request: Request): Promise<{ error: string } | { step: "face" | "face-setup"; options: unknown; cookie: string }> {
  const wait = openBody<Wait>("wait", readWait(request));
  if (!wait || (wait.kind !== "face" && wait.kind !== "face-setup")) return { error: "The six numbers come first." };
  const { rpID } = relyingParty(request);
  if (wait.kind === "face-setup") {
    const options = await generateRegistrationOptions({
      rpName: "Mavren",
      rpID,
      userName: "owner",
      userDisplayName: "The owner",
      userID: new TextEncoder().encode("owner"),
      attestationType: "none",
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
    });
    const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "face-setup", challenge: options.challenge }, 10 * 60 * 1000));
    return { step: "face-setup", options, cookie };
  }
  const keys = (await readKeys()).filter((key) => key.person === "owner");
  if (!keys.length) return { error: "This device has not learned your face or fingerprint." };
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials: keys.map((key) => ({ id: key.id })),
  });
  const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "face", challenge: options.challenge }, 10 * 60 * 1000));
  return { step: "face", options, cookie };
}

export async function faceCheck(
  request: Request,
  response: RegistrationResponseJSON | AuthenticationResponseJSON,
  home: boolean,
): Promise<{ error: string } | { person: { id: string; name: string; role: Role }; cookies: string[] }> {
  const wait = openBody<Wait>("wait", readWait(request));
  if (!wait || (wait.kind !== "face" && wait.kind !== "face-setup") || !wait.challenge) return { error: "Start the face check again." };
  const person = personFrom("owner");
  if (!person) return { error: "The owner is not on the door." };
  const { origin, rpID } = relyingParty(request);
  if (wait.kind === "face-setup") {
    const verified = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: wait.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }).catch(() => null);
    if (!verified?.verified || !verified.registrationInfo.userVerified) return { error: "This device did not check your face or fingerprint." };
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
      requireUserVerification: true,
      credential: { id: key.id, publicKey: toBytes(key.publicKey), counter: key.counter },
    }).catch(() => null);
    if (!verified?.verified || !verified.authenticationInfo.userVerified) return { error: "This device did not check your face or fingerprint." };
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
    userVerification: "required",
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
  if (code.length < 4) return { error: "The new code needs at least four characters." };
  const keys = await readKeys();
  const key = keys.find((item) => item.person === "owner" && (item.home || item.away) && item.id === response.id);
  if (!key) return { error: "That was not the house, or the place kept away from it." };
  const { origin, rpID } = relyingParty(request);
  const verified = await verifyAuthenticationResponse({
    response,
    expectedChallenge: wait.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: { id: key.id, publicKey: toBytes(key.publicKey), counter: key.counter },
  }).catch(() => null);
  if (!verified?.verified || !verified.authenticationInfo.userVerified) return { error: "This device did not check your face or fingerprint." };
  const factors = await readFactors();
  const factor = factors.owner;
  if (!factor) return { error: "There is no paper code on file." };
  const left = await lockedFor("spare", "owner");
  if (left > 0) return { error: tooMany(left), locked: true };
  const index = factor.backup.findIndex((hash) => codeMatches(hash, spare));
  if (index < 0) {
    await missed("spare", "owner");
    return { error: "That spare code is wrong or already used." };
  }
  await forgiven("spare", "owner");
  key.counter = verified.authenticationInfo.newCounter;
  await writeKeys(keys.filter((item) => item.person !== "owner" || item.id === key.id));
  const codes = await readCodes();
  codes.owner = code;
  await writeCodes(codes);
  const secret = randomSecret();
  const backups = Array.from({ length: 8 }, () => spareCode());
  delete factors.owner;
  await writeFactors(factors);
  const cookie = waitCookie(sealBody("wait", { id: "owner", kind: "setup", secret, backup: backups.map(hashCode) }, 10 * 60 * 1000));
  return { step: "setup", secret, backups, cookie };
}

export async function awayOptions(request: Request): Promise<{ error: string } | { options: unknown; cookie: string }> {
  const person = openSeal(readCookie(request));
  if (!person || person.role !== "chairman") return { error: "Only the owner can add the device kept away from the house." };
  const { rpID } = relyingParty(request);
  const existing = (await readKeys()).filter((key) => key.person === "owner");
  const options = await generateRegistrationOptions({
    rpName: "Mavren",
    rpID,
    userName: "owner",
    userDisplayName: "The owner",
    userID: new TextEncoder().encode("owner-away"),
    attestationType: "none",
    excludeCredentials: existing.map((key) => ({ id: key.id })),
    authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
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
    requireUserVerification: true,
  }).catch(() => null);
  if (!verified?.verified || !verified.registrationInfo.userVerified) return { error: "This device did not check your face or fingerprint." };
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
  const parsed = await readSealed<Ledger | null>(FILE, null);
  if (!parsed || typeof parsed !== "object" || !parsed.released || !parsed.kin) return initialLedger();
  return parsed;
}

export async function writeLedger(ledger: Ledger): Promise<void> {
  await writeSealed(FILE, ledger);
}

export function forPerson(ledger: Ledger, role: Role): Ledger {
  return { ...ledger, role };
}

export function acceptLedger(prev: Ledger, next: Ledger, role: Role): { ok: Ledger } | { error: string } {
  try {
    return authorChange(prev, next, role, todayStamp());
  } catch {
    return { error: "That change is not a bill this company has." };
  }
}
