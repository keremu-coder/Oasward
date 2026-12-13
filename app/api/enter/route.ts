import { beginSignIn, clientSource, endSignIn, doorState, isOwner, liveSeat, readCookie, readWait, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  const asked = new URL(request.url).searchParams.get("company") || "home";
  const door = await doorState(Boolean(person), person?.company || asked, isOwner(person));
  const named = person ? door.people.find((item) => item.id === person.id) : null;
  return Response.json({ ...door, person: person && named ? { ...person, name: named.name } : person });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as unknown;
  // A body that is not JSON, is not a plain object, names nobody, or carries values of the wrong type is a malformed request.
  // It must never be answered as if a real person had no code, and nothing odd (arrays, objects) may reach the sign-in logic.
  const bad = () => Response.json({ error: "Send the person and the code as JSON." }, { status: 400 });
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad();
  const { id, code, company } = body as Record<string, unknown>;
  if (typeof id !== "string" || id.trim() === "" || id.length > 64 || typeof code !== "string" || code.length > 256) return bad();
  if (company !== undefined && company !== null && company !== "" && (typeof company !== "string" || !(company === "home" || /^co-[a-f0-9]{8}$/.test(company)))) return bad();
  const result = await beginSignIn(id, code, clientSource(request), (company as string | null | undefined) || "home", readWait(request));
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
