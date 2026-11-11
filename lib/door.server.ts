import { createHmac, timingSafeEqual } from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { initialLedger, seatChange, type Ledger, type Role } from "./ledger";

const SECRET = "mavren-sample-door-change-before-a-company";
const COOKIE = "mavren-seat";
const FILE = path.join(process.cwd(), "data", "ledger.json");

export const DOOR: { id: string; name: string; role: Role; code: string }[] = [
  { id: "owner", name: "The owner", role: "chairman", code: "1908" },
  { id: "amaka", name: "Amaka Briggs", role: "finance", code: "5521" },
  { id: "chinedu", name: "Chinedu Okoro", role: "procurement", code: "7730" },
  { id: "tunde", name: "Tunde Bakare", role: "site", code: "6614" },
  { id: "witness", name: "A witness", role: "witness", code: "2288" },
];

export function doorNames() {
  return DOOR.map((person) => ({ id: person.id, name: person.name }));
}

export function signIn(id: string, code: string): { id: string; name: string; role: Role } | null {
  const person = DOOR.find((item) => item.id === id && item.code === code);
  if (!person) return null;
  return { id: person.id, name: person.name, role: person.role };
}

export function seal(personId: string): string {
  const body = Buffer.from(JSON.stringify({ id: personId, exp: Date.now() + 12 * 60 * 60 * 1000 })).toString("base64url");
  const sig = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function openSeal(token: string | null): { id: string; name: string; role: Role } | null {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = createHmac("sha256", SECRET).update(body).digest("base64url");
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString()) as { id: string; exp: number };
    if (typeof parsed.exp !== "number" || parsed.exp < Date.now()) return null;
    const person = DOOR.find((item) => item.id === parsed.id);
    if (!person) return null;
    return { id: person.id, name: person.name, role: person.role };
  } catch {
    return null;
  }
}

export function readCookie(request: Request): string | null {
  const raw = request.headers.get("cookie") ?? "";
  const hit = raw.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return hit ? decodeURIComponent(hit.slice(COOKIE.length + 1)) : null;
}

export function setCookie(token: string): string {
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=43200`;
}

export function clearCookie(): string {
  return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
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
