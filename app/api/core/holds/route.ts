import { confirmOwnerPhone, liveSeat, readCompany, readCookie, readGroup, refuseCrossSite } from "@/lib/door.server";
import { coreEnabled } from "@/lib/core.server";
import { cleanDecision, decideHeldPayment, listHeldPayments } from "@/lib/holds.server";
import { coreOwner, type Owner } from "@/lib/support.server";
import { serial } from "@/lib/store";

// Owner-only. List payments held for the owner, and release or reject one (needs fresh six numbers).
async function owner(request: Request): Promise<{ who: Owner } | { response: Response }> {
  const foreign = refuseCrossSite(request);
  if (foreign) return { response: foreign };
  const person = await liveSeat(readCookie(request));
  if (!person) return { response: Response.json({ error: "Sign in as yourself." }, { status: 401 }) };
  if (person.role !== "chairman") return { response: Response.json({ error: "Only the owner can do this." }, { status: 403 }) };
  if (!coreEnabled()) return { response: Response.json({ error: "This is not switched on yet." }, { status: 503 }) };
  try {
    const group = await readGroup();
    const key = group.openBy[person.id] ?? group.open ?? "home";
    const book = await readCompany(person.id);
    return { who: await coreOwner(key, book.name) };
  } catch {
    return { response: Response.json({ error: "The database did not answer." }, { status: 503 }) };
  }
}

export async function GET(request: Request) {
  const found = await owner(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ holds: await listHeldPayments(found.who) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}

export const POST = serial(async (request: Request) => {
  const found = await owner(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { hold?: unknown; decision?: unknown; reason?: unknown; key?: unknown; code?: unknown } | null;
  const clean = cleanDecision({ hold: body?.hold, decision: body?.decision, reason: body?.reason, key: body?.key });
  if ("error" in clean) return Response.json({ error: clean.error }, { status: 400 });
  // The six numbers are checked now, so the decision rests on a fresh proof and not only on the sign-in from earlier.
  const proof = await confirmOwnerPhone(String(body?.code ?? ""));
  if ("error" in proof) return Response.json({ error: proof.error }, { status: proof.locked ? 429 : 401 });
  const result = await decideHeldPayment(found.who, clean);
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true, state: result.state });
});
