import { confirmCompanyOwnerPhone, isCompanyOwner, liveSeat, readCompany, readCookie, readLedger, refuseCrossSite, scopeOf } from "@/lib/door.server";
import { coreEnabled } from "@/lib/core.server";
import { cleanDecision, decideHeldPayment, listHeldPayments } from "@/lib/holds.server";
import { coreOwner, type Owner } from "@/lib/support.server";
import { serial } from "@/lib/store";
import { HELD_FREEZE_WORDS, heldFreeze, readFreeze, type HeldFreeze } from "@/lib/freeze.server";
import { recordRefusal } from "@/lib/securityaudit.server";

// Owner-only. List payments held for the owner, and release or reject one (needs fresh six numbers).
async function owner(request: Request): Promise<{ who: Owner; name: string; key: string; scope: string | undefined } | { response: Response }> {
  const foreign = refuseCrossSite(request);
  if (foreign) return { response: foreign };
  const person = await liveSeat(readCookie(request));
  if (!person) return { response: Response.json({ error: "Sign in as yourself." }, { status: 401 }) };
  if (!isCompanyOwner(person)) {
    // Written to the company's security record, in its own transaction. The seat label comes from the sealed session, not from the request.
    if (coreEnabled()) {
      const hold = request.method === "POST" ? String(((await request.clone().json().catch(() => null)) as { hold?: unknown } | null)?.hold ?? "") : "";
      await (async () => {
        const book = await readCompany(person.id, scopeOf(person));
        const who = await coreOwner(person.company, book.name);
        await recordRefusal({
          tenant: who.tenant, seat: person.id, action: request.method === "POST" ? "hold.release_refused" : "permission.refused",
          subjectType: request.method === "POST" ? "hold" : "held_payments",
          subjectRef: /^[0-9a-f-]{36}$/i.test(hold) ? hold : "list", reason: "not_owner",
        });
      })().catch(() => undefined);
    }
    return { response: Response.json({ error: "Only this company's owner can do this." }, { status: 403 }) };
  }
  if (!coreEnabled()) return { response: Response.json({ error: "This is not switched on yet." }, { status: 503 }) };
  try {
    const key = person.company;
    const book = await readCompany(person.id, scopeOf(person));
    return { who: await coreOwner(key, book.name), name: book.name, key, scope: scopeOf(person) };
  } catch {
    return { response: Response.json({ error: "The database did not answer." }, { status: 503 }) };
  }
}

export async function GET(request: Request) {
  const found = await owner(request);
  if ("response" in found) return found.response;
  try {
    const [holds, read, stored] = await Promise.all([listHeldPayments(found.who), readFreeze(found.key, found.name), readLedger(found.scope)]);
    // One explicit state. There is no true/false "frozen": an answer that could not be established is UNKNOWN, never "not frozen".
    return Response.json({ holds, freeze: heldFreeze(read, stored.frozen) }, { headers: { "cache-control": "no-store" } });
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
  // A release (or completing one) starts only when the freeze is established as OFF (or the bill-book flag alone applies and is off).
  // UNKNOWN, MISMATCH, NOT_INSTALLED and ON all refuse, before the six numbers are used. Rejecting and cancelling stay possible.
  if (clean.decision === "release" || clean.decision === "finish") {
    // If the bill-book flag cannot be read the answer is UNKNOWN (refused), not a guess in either direction.
    const book = await readLedger(found.scope).then((ledger) => ({ ok: true as const, frozen: ledger.frozen }), () => ({ ok: false as const, frozen: true }));
    const read = await readFreeze(found.key, found.name);
    const freeze: HeldFreeze = book.ok ? heldFreeze(read, book.frozen) : { state: "UNKNOWN", releaseAllowed: false };
    if (!freeze.releaseAllowed) {
      await recordRefusal({ tenant: found.who.tenant, actor: found.who.owner, action: "hold.release_refused", subjectType: "hold", subjectRef: clean.hold, reason: `freeze_${freeze.state.toLowerCase()}` });
      return Response.json({ error: HELD_FREEZE_WORDS[freeze.state as Exclude<typeof freeze.state, "OFF">] ?? HELD_FREEZE_WORDS.UNKNOWN, freeze }, { status: 423, headers: { "cache-control": "no-store" } });
    }
  }
  // The six numbers are checked now, so the decision rests on a fresh proof and not only on the sign-in from earlier.
  const proof = await confirmCompanyOwnerPhone(request, String(body?.code ?? ""));
  if ("error" in proof) return Response.json({ error: proof.error }, { status: proof.locked ? 429 : 401 });
  const result = await decideHeldPayment(found.who, clean);
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true, state: result.state });
});
