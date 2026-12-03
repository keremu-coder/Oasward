import { confirmCompanyOwnerPhone, isCompanyOwner, liveSeat, readCompany, readCookie, refuseCrossSite, scopeOf } from "@/lib/door.server";
import { coreEnabled } from "@/lib/core.server";
import { allowSupport, cleanGrant, coreOwner, endSupport, listSupport, type Owner } from "@/lib/support.server";
import { serial } from "@/lib/store";

// Owner-only. List the permissions given to Oasward support, give one (needs fresh six numbers), or end one.
async function owner(request: Request): Promise<{ who: Owner } | { response: Response }> {
  const foreign = refuseCrossSite(request);
  if (foreign) return { response: foreign };
  const person = await liveSeat(readCookie(request));
  if (!person) return { response: Response.json({ error: "Sign in as yourself." }, { status: 401 }) };
  if (!isCompanyOwner(person)) return { response: Response.json({ error: "Only this company's owner can do this." }, { status: 403 }) };
  if (!coreEnabled()) return { response: Response.json({ error: "This is not switched on yet." }, { status: 503 }) };
  try {
    const key = person.company;
    const book = await readCompany(person.id, scopeOf(person));
    return { who: await coreOwner(key, book.name) };
  } catch {
    return { response: Response.json({ error: "The database did not answer." }, { status: 503 }) };
  }
}

export async function GET(request: Request) {
  const found = await owner(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ grants: await listSupport(found.who) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}

export const POST = serial(async (request: Request) => {
  const found = await owner(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { scope?: unknown; hours?: unknown; reason?: unknown; code?: unknown } | null;
  const clean = cleanGrant({ scope: body?.scope, hours: body?.hours, reason: body?.reason });
  if ("error" in clean) return Response.json({ error: clean.error }, { status: 400 });
  // The six numbers are checked now, so the permission rests on a fresh proof and not only on the sign-in from earlier.
  const proof = await confirmCompanyOwnerPhone(request, String(body?.code ?? ""));
  if ("error" in proof) return Response.json({ error: proof.error }, { status: proof.locked ? 429 : 401 });
  const result = await allowSupport(found.who, clean);
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true, id: result.id }, { headers: { "cache-control": "no-store" } });
});

export const DELETE = serial(async (request: Request) => {
  const found = await owner(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const result = await endSupport(found.who, String(body?.id ?? ""));
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
