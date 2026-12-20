import { exclusive } from "@/lib/exclusive";
import { FREEZE_STEP, SIX_REPLAYED, SIX_UNAVAILABLE, acceptLedger, confirmCompanyOwnerPhone, forPerson, liveSeat, readCompany, readCookie, readGroup, readLedger, refuseCrossSite, scopeOf, writeLedger } from "@/lib/door.server";
import { serial } from "@/lib/store";
import { freezeStatus, readFreeze, writeFreeze } from "@/lib/freeze.server";
import { coreOwner } from "@/lib/support.server";
import { coreEnabled } from "@/lib/core.server";
import { recordRefusal } from "@/lib/securityaudit.server";

// The company-wide payment freeze: read its state, turn it on, lift it.
//
// Turning it on or off needs the owner's own seat AND a fresh proof of the owner's six numbers (the same check that guards a held-payment
// release). A signed-in session alone is not enough, and no staff seat can do it. The database is told first. If the database cannot be
// told, nothing is changed here and the owner is told it failed. Success is reported only after every store that holds the freeze has been written.

async function key(person: { id: string }, scope: string | undefined): Promise<string> {
  const group = await readGroup();
  return scope ?? group.openBy[person.id] ?? group.open ?? "home";
}

const noStore = { "cache-control": "no-store" };

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const scope = scopeOf(person);
  const book = await readCompany(person.id, scope);
  const read = await readFreeze(await key(person, scope), book.name);
  const stored = await readLedger(scope);
  return Response.json(freezeStatus(read, stored.frozen), { headers: noStore });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { on?: unknown; code?: unknown } | null;
  if (typeof body?.on !== "boolean") return Response.json({ error: "Say whether to freeze or lift." }, { status: 400 });
  const on = body.on;
  const scope = scopeOf(person);
  const refuse = async (reason: string) => {
    if (!coreEnabled()) return;
    const book = await readCompany(person.id, scope);
    await coreOwner(await key(person, scope), book.name)
      .then((who) => recordRefusal({ tenant: who.tenant, seat: person.id, action: "payment.freeze_refused", subjectType: "bill_book", subjectRef: "payment_freeze", reason }))
      .catch(() => undefined);
  };
  if (person.role !== "chairman") {
    await refuse("owner_authority_required");
    return Response.json({ error: "Only the company owner can freeze or lift payments." }, { status: 403 });
  }
  // Freezing has its own wrong-try bucket (never locked for more than a minute); lifting stays on the strict shared one.
  const proof = await confirmCompanyOwnerPhone(request, String(body?.code ?? ""), on ? FREEZE_STEP : "alert");
  if ("error" in proof) {
    await refuse(proof.locked ? "owner_proof_locked" : proof.error === SIX_REPLAYED ? "owner_proof_replayed" : proof.error === SIX_UNAVAILABLE ? "owner_proof_unavailable" : "owner_proof_failed");
    return Response.json({ error: proof.error }, { status: proof.locked ? 429 : 401, headers: noStore });
  }
  try {
    return await exclusive("ledger", async () => {
      const book = await readCompany(person.id, scope);
      const companyId = await key(person, scope);
      const stored = await readLedger(scope);
      // 1. The database first. If it cannot be told, nothing else changes and nothing is reported as done.
      const saved = await writeFreeze(companyId, book.name, on, on ? "Owner froze payments" : "Owner lifted the freeze");
      if ("error" in saved) return Response.json({ error: saved.error }, { status: 503, headers: noStore });
      // The company records could not be changed because this database lacks the update. Lifting would then leave them frozen while the
      // bill book is lifted, so it is refused. Freezing is the safe direction and goes ahead for the bill book alone, and says so.
      if (saved.state === "not_installed" && !on && (await readFreeze(companyId, book.name)).state === "on") {
        return Response.json({ error: "The company records are frozen and cannot be lifted until the database update is applied. Nothing was changed." }, { status: 503, headers: noStore });
      }
      // 2. The bill book, through the normal rules, so the change is written to the record.
      const prev = forPerson(stored, person.role);
      const result = acceptLedger(prev, { ...prev, frozen: on }, person.role, person.name);
      if ("error" in result) return Response.json({ error: result.error }, { status: 403, headers: noStore });
      try {
        await writeLedger(result.ok, scope);
      } catch {
        return Response.json({ error: on ? "The freeze was saved in the company records but the bill book could not be updated. Try again." : "The company records were told to lift the freeze but the bill book could not be updated, so bills stay frozen. Try again.", partial: true }, { status: 503, headers: noStore });
      }
      const after = freezeStatus(await readFreeze(companyId, book.name), on);
      const covered = saved.state === "on" || saved.state === "off";
      // Say plainly when only the bill book was changed. The caller must never read ok:true as "every release step is stopped".
      const note = covered ? undefined : on ? "Only the bill book is frozen. Payments in the company records are NOT frozen because the database freeze is not installed here." : "Only the bill book was lifted. The database freeze is not installed here.";
      return Response.json({ ok: true, frozen: on, coverage: covered ? "database" : "bill_book_only", status: after.status, ...(note ? { note } : {}) }, { headers: noStore });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("The record")) return Response.json({ error: message }, { status: 503, headers: noStore });
    throw error;
  }
});
