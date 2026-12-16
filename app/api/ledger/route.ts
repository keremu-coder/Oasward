import { recordSeatRefusal } from "@/lib/seatrefusal.server";
import { exclusive } from "@/lib/exclusive";
import { acceptLedger, alertCompany, forPerson, liveSeat, readCompany, readCookie, readGroup, readLedger, refuseCrossSite, scopeOf, trialView, writeLedger } from "@/lib/door.server";
import { tellIfNew } from "@/lib/alert.server";
import { ceoAlerts } from "@/lib/centre";
import { initialLedger, listedPayments, hideInvoiceNumbers, keepStoredNotes, ownerOnly, redactNotes, todayStamp, type Ledger } from "@/lib/ledger";
import { serial } from "@/lib/store";
import { mirrorDecisions, newOwnerDecisions } from "@/lib/shadow.server";
import { readFreeze, writeFreeze } from "@/lib/freeze.server";
import { coreOwner } from "@/lib/support.server";
import { coreEnabled } from "@/lib/core.server";
import { recordRefusal } from "@/lib/securityaudit.server";

/** The company key the core records use for this seat, the same way the decision mirror finds it. */
async function companyKey(person: { id: string }, scope: string | undefined): Promise<string> {
  const group = await readGroup();
  return scope ?? group.openBy[person.id] ?? group.open ?? "home";
}

function locked(error: unknown) {
  const message = error instanceof Error ? error.message : "The record did not open.";
  if (message.startsWith("The record")) return Response.json({ error: message }, { status: 503 });
  throw error;
}

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const scope = scopeOf(person);
  try {
    const [company, storedLedger] = await Promise.all([readCompany(person.id, scope), readLedger(scope)]);
    const freeze = await readFreeze(await companyKey(person, scope), company.name);
    // The database freeze is the authority. The bill-book flag follows it, so every screen shows the same state.
    const ledger = redactNotes(forPerson(freeze.state === "on" ? { ...storedLedger, frozen: true } : storedLedger, person.role), person.role);
    return Response.json({ ledger, person, company: hideInvoiceNumbers(company, person.role), freeze: freeze.state }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return locked(error);
  }
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const next = (await request.json().catch(() => null)) as Ledger | null;
  if (!next) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const scope = scopeOf(person);
  try {
    // One change at a time, so two seats saving together cannot overwrite each other.
    return await exclusive("ledger", async () => {
      const book = await readCompany(person.id, scope);
      const key = await companyKey(person, scope);
      const storedRaw = await readLedger(scope);
      const freeze = await readFreeze(key, book.name);
      const addingReleaseEarly = Object.keys(next.released ?? {}).some((id) => !storedRaw.released[id]);
      // If the database cannot be asked, no release goes through. A freeze must never be skipped because a check failed.
      if (freeze.state === "unreadable" && addingReleaseEarly) {
        return Response.json({ error: "The payment freeze could not be checked just now, so nothing was released. Try again in a moment." }, { status: 503 });
      }
      // A freeze set in the bill book before the database freeze existed is carried across, so both systems stop together.
      if (storedRaw.frozen && freeze.state === "off") await writeFreeze(key, book.name, true, "Kept in step with the bill-book freeze");
      const stored = freeze.state === "on" ? { ...storedRaw, frozen: true } : storedRaw;
      const trial = await trialView();
      const addingRelease = Object.keys(next.released ?? {}).some((id) => !stored.released[id]);
      if (trial.left !== null && trial.left < 0 && (addingRelease || next.issue === true)) {
        return Response.json({ error: trial.sentence }, { status: 403 });
      }
      const before = ceoAlerts(stored);
      const prev = forPerson(stored, person.role);
      const result = acceptLedger(prev, keepStoredNotes(stored, next, person.role), person.role, person.name);
      if ("error" in result) {
        // A refusal for a seat that may not do this is kept in the company's security record, in its own transaction.
        if (result.error === ownerOnly(person.role) && coreEnabled()) {
          const action = Boolean(next.frozen) !== Boolean(prev.frozen) ? "payment.freeze_refused" : "owner_control.change_refused";
          await coreOwner(key, book.name).then((who) => recordRefusal({ tenant: who.tenant, seat: person.id, action, subjectType: "bill_book", subjectRef: action === "payment.freeze_refused" ? "payment_freeze" : "owner_control", reason: "owner_authority_required" })).catch(() => undefined);
        }
        return Response.json({ error: result.error }, { status: 403 });
      }
      // The freeze is never changed here. Turning it on or off needs the owner's fresh six numbers and goes through /api/freeze,
      // which saves the database first. A bill-book save that tries to change it is refused, so no session alone can do it.
      if (Boolean(result.ok.frozen) !== Boolean(stored.frozen)) {
        return Response.json({ error: "Freezing or lifting payments needs your six numbers. Use the Payment freeze button." }, { status: 403 });
      }
      await writeLedger(result.ok, scope);
      // Copy any new owner decision into the core database. This runs after the live save, ignores its own failures,
      // and changes nothing the person sees.
      await (async () => {
        const decisions = newOwnerDecisions(stored, result.ok);
        if (decisions.length === 0) return;
        const group = await readGroup();
        const key = scope ?? group.openBy[person.id] ?? group.open ?? "home";
        const book = await readCompany(person.id, scope);
        await mirrorDecisions({ key, name: book.name, ownerName: "The owner" }, decisions, listedPayments());
      })().catch(() => undefined);
      await tellIfNew(await alertCompany(person.id, scope), before, ceoAlerts(result.ok)).catch(() => undefined);
      const company = await readCompany(person.id, scope);
      return Response.json({ ledger: redactNotes(forPerson(result.ok, person.role), person.role), person, company: hideInvoiceNumbers(company, person.role) });
    });
  } catch (error) {
    return locked(error);
  }
});

export const PUT = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.role !== "chairman") {
    await recordSeatRefusal(person, "sample_restore");
    return Response.json({ error: "Only the company owner can restore the sample. A decision cannot be wiped." }, { status: 403 });
  }
  try {
    return await exclusive("ledger", async () => {
      const book = await readCompany(person.id, scopeOf(person));
      if (book.live) return Response.json({ error: "A live company does not take the practice bills back." }, { status: 403 });
      const prev = await readLedger(scopeOf(person));
      const seed = initialLedger();
      const extra = prev.reports.filter((report) => !seed.reports.some((item) => item.id === report.id));
      const ledger: Ledger = {
        ...seed,
        role: person.role,
        reports: [...extra, ...seed.reports],
        audit: [
          {
            id: `restore-${todayStamp()}`,
            at: todayStamp(),
            actor: "Chairman",
            text: "Sample bills restored. The record of what was decided was kept.",
            tone: "alert",
          },
          ...prev.audit,
        ],
      };
      await writeLedger(ledger, scopeOf(person));
      return Response.json({ ledger: redactNotes(ledger, person.role), person });
    });
  } catch (error) {
    return locked(error);
  }
});
