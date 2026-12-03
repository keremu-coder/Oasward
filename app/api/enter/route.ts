import { beginSignIn, clientSource, endSignIn, doorState, isOwner, isPlatformOperatorInCustomerCompany, liveSeat, readCookie, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (isPlatformOperatorInCustomerCompany(person)) {
    return Response.json({ error: "The Oasward platform operator cannot inspect a customer's sign-in door or staff roster." }, { status: 403 });
  }
  const asked = new URL(request.url).searchParams.get("company") || "home";
  const door = await doorState(Boolean(person), person?.company || asked, isOwner(person));
  const named = person ? door.people.find((item) => item.id === person.id) : null;
  return Response.json({ ...door, person: person && named ? { ...person, name: named.name } : person });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { id?: string; code?: string; company?: string } | null;
  const result = await beginSignIn(body?.id ?? "", body?.code ?? "", clientSource(request), body?.company || "home");
  if ("error" in result) return Response.json({ error: result.error }, { status: result.locked ? 429 : 401 });
  if (result.step === "in") {
    const headers = new Headers();
    for (const cookie of result.cookies) headers.append("set-cookie", cookie);
    return Response.json({ step: "in", person: result.person }, { headers });
  }
  return Response.json(
    { step: result.step, secret: result.secret, backups: result.backups },
    { headers: { "set-cookie": result.cookie } },
  );
});

export const DELETE = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const headers = new Headers();
  for (const cookie of await endSignIn(readCookie(request))) headers.append("set-cookie", cookie);
  return Response.json({ ok: true }, { headers });
});
