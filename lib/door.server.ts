import { createHmac, timingSafeEqual } from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { initialLedger, seatChange, type Ledger, type Role } from "./ledger";
import { hashCode, randomSecret, spareCode, totpMatches, codeMatches } from "./totp";

const SECRET = "mavren-sample-door-change-before-a-company";
const SEAT = "mavren-seat";
const WAIT = "mavren-wait";
const FILE = path.join(process.cwd(), "data", "ledger.json");
const FACTORS = path.join(process.cwd(), "data", "factors.json");

export const DOOR: { id: string; name: string; role: Role; code: string }[] = [
  { id: "owner", name: "The owner", role: "chairman", code: "1908" },
  { id: "amaka", name: "Amaka Briggs", role: "finance", code: "5521" },
  { id: "chinedu", name: "Chinedu Okoro", role: "procurement", code: "7730" },
  { id: "tunde", name: "Tunde Bakare", role: "site", code: "6614" },
  { id: "witness", name: "A witness", role: "witness", code: "2288" },
];

type Factor = { secret: string; backup: string[] };
type Wait =
  | { id: string; exp: number; kind: "factor" }
  | { id: string; exp: number; kind: "setup"; secret: string; backup: string[] };

export function doorNames() {
  return DOOR.map((person) => ({ id: person.id, name: person.name }));
}

export function signIn(id: string, code: string): { id: string; name: string; role: Role } | null {
  const person = DOOR.find((item) => item.id === id && item.code === code);
  if (!person) return null;
  return { id: person.id, name: person.name, role: person.role };
}

function sealBody(prefix: string, payload: unknown, ms: number): string {
  const body = Buffer.from(JSON.stringify({ ...(payload as object), exp: Date.now() + ms })).toString("base64url");
  const sig = createHmac("sha256", SECRET).update(`${prefix}.${body}`).digest("base64url");
  return `${body}.${sig}`;
}

function openBody<T>(prefix: string, token: string | null): (T & { exp: number }) | null {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = createHmac("sha256", SECRET).update(`${prefix}.${body}`).digest("base64url");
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

export function setCookie(token: string): string {
  return `${SEAT}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=43200`;
}

export function clearCookie(): string {
  return `${SEAT}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

function waitCookie(token: string): string {
  return `${WAIT}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=600`;
}

function clearWait(): string {
  return `${WAIT}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

export function readWait(request: Request): string | null {
  return readCookie(request, WAIT);
}

export function clearedCookies(): string[] {
  return [clearCookie(), clearWait()];
}

async function readFactors(): Promise<Record<string, Factor>> {
  try {
    return JSON.parse(await readFile(FACTORS, "utf8")) as Record<string, Factor>;
  } catch {
    return {};
  }
}

async function writeFactors(factors: Record<string, Factor>): Promise<void> {
  await mkdir(path.dirname(FACTORS), { recursive: true });
  await writeFile(FACTORS, JSON.stringify(factors));
}

export async function beginSignIn(id: string, code: string): Promise<{ error: string } | { step: "setup" | "factor"; secret?: string; backups?: string[]; cookie: string }> {
  const person = signIn(id, code);
  if (!person) return { error: "That code does not match that person." };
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

export async function finishSignIn(token: string | null, digits: string): Promise<{ error: string } | { person: { id: string; name: string; role: Role }; cookies: string[] }> {
  const wait = openBody<Wait>("wait", token);
  if (!wait) return { error: "Enter your code again, then the six numbers." };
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
    if (totpMatches(factor.secret, digits)) {
      // the six numbers stand
    } else {
      const index = factor.backup.findIndex((hash) => codeMatches(hash, digits));
      if (index < 0) return { error: "Those numbers are wrong." };
      factor.backup.splice(index, 1);
      factors[person.id] = factor;
      await writeFactors(factors);
    }
  }
  return { person, cookies: [setCookie(seal(person.id)), clearWait()] };
}

export async function readLedger(): Promise<Ledger> {
  try {
    const raw = await readFile(FILE, "utf8");
    const parsed = JSON.parse(raw) as Ledger;
    if (!parsed || typeof parsed !== "object" || !parsed.released || !parsed.kin) return initialLedger();
    return parsed;
  } catch {
    return initialLedger();
  }
}

export async function writeLedger(ledger: Ledger): Promise<void> {
  await mkdir(path.dirname(FILE), { recursive: true });
  await writeFile(FILE, JSON.stringify(ledger));
}

export function forPerson(ledger: Ledger, role: Role): Ledger {
  return { ...ledger, role };
}

export function acceptLedger(prev: Ledger, next: Ledger, role: Role): { ok: Ledger } | { error: string } {
  try {
    const error = seatChange(prev, { ...next, role }, role);
    if (error) return { error };
    return { ok: { ...next, role } };
  } catch {
    return { error: "That change is not a bill this company has." };
  }
}
