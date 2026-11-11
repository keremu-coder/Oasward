import { acceptLedger, forPerson, openSeal, readCookie, readLedger, writeLedger } from "@/lib/door.server";
import { initialLedger, type Ledger } from "@/lib/ledger";

export async function GET(request: Request) {
  const person = openSeal(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const ledger = forPerson(await readLedger(), person.role);
  return Response.json({ ledger, person });
}

export async function POST(request: Request) {
  const person = openSeal(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const next = (await request.json().catch(() => null)) as Ledger | null;
  if (!next) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const prev = forPerson(await readLedger(), person.role);
  const result = acceptLedger(prev, next, person.role);
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  await writeLedger(result.ok);
  return Response.json({ ledger: result.ok, person });
}

export async function PUT(request: Request) {
  const person = openSeal(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.role !== "chairman") {
    return Response.json({ error: "Only the owner can restore the sample. A decision cannot be wiped." }, { status: 403 });
  }
  const ledger = forPerson(initialLedger(), person.role);
  await writeLedger(ledger);
  return Response.json({ ledger, person });
}
