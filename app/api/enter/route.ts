import { clearCookie, doorNames, openSeal, readCookie, seal, setCookie, signIn } from "@/lib/door.server";

export async function GET(request: Request) {
  const person = openSeal(readCookie(request));
  return Response.json({ people: doorNames(), person });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: string; code?: string } | null;
  const person = signIn(body?.id ?? "", body?.code ?? "");
  if (!person) {
    return Response.json({ error: "That code does not match that person." }, { status: 401 });
  }
  return Response.json({ person }, { headers: { "set-cookie": setCookie(seal(person.id)) } });
}

export async function DELETE() {
  return Response.json({ ok: true }, { headers: { "set-cookie": clearCookie() } });
}
