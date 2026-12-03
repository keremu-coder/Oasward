import { exclusive } from "@/lib/exclusive";
import { acceptLedger, alertCompany, forPerson, liveSeat, readCompany, readCookie, readGroup, readLedger, refuseCrossSite, scopeOf, trialView, writeLedger } from "@/lib/door.server";
import { tellIfNew } from "@/lib/alert.server";
import { ceoAlerts } from "@/lib/centre";
import { initialLedger, listedPayments, hideInvoiceNumbers, keepStoredNotes, redactNotes, todayStamp, type Ledger } from "@/lib/ledger";
import { serial } from "@/lib/store";
import { mirrorDecisions, newOwnerDecisions } from "@/lib/shadow.server";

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
  if (person.id === "owner" && person.company !== "home") {
    return Response.json({ error: "Customer company records are not available to the Oasward platform operator. Use the company's approved support-access process." }, { status: 403 });
  }
  const scope = scopeOf(person);
  try {
    const [company, storedLedger] = await Promise.all([readCompany(person.id, scope), readLedger(scope)]);
    const ledger = redactNotes(forPerson(storedLedger, person.role), person.role);
    return Response.json({ ledger, person, company: hideInvoiceNumbers(company, person.role) });
  } catch (error) {
    return locked(error);
  }
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.id === "owner" && person.company !== "home") {
    return Response.json({ error: "The Oasward platform operator cannot change a customer's ledger." }, { status: 403 });
  }
  const next = (await request.json().catch(() => null)) as Ledger | null;
  if (!next) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const scope = scopeOf(person);
  try {
    // One change at a time, so two seats saving together cannot overwrite each other.
    return await exclusive("ledger", async () => {
      await readCompany(person.id, scope);
      const stored = await readLedger(scope);
      const trial = await trialView();
      const addingRelease = Object.keys(next.released ?? {}).some((id) => !stored.released[id]);
      if (trial.left !== null && trial.left < 0 && (addingRelease || next.issue === true)) {
        return Response.json({ error: trial.sentence }, { status: 403 });
      }
      const before = ceoAlerts(stored);
      const prev = forPerson(stored, person.role);
      const result = acceptLedger(prev, keepStoredNotes(stored, next, person.role), person.role, person.name);
      if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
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
  if (person.id === "owner" && person.company !== "home") {
    return Response.json({ error: "The Oasward platform operator cannot restore or change a customer's ledger." }, { status: 403 });
  }
  if (person.role !== "chairman") {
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
