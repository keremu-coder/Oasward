import { coreEnabled } from "@/lib/core.server";
import { liveSeat, readCompany, readCookie, readGroup, readLedger, refuseCrossSite } from "@/lib/door.server";
import { listedPayments } from "@/lib/ledger";
import { backfill, reconcile } from "@/lib/shadow.server";
import { serial } from "@/lib/store";

// Owner-only: does the core mirror agree with the live book's owner decisions? Returns counts and payment ids only.
export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.role !== "chairman") return Response.json({ error: "Only the owner can run this check." }, { status: 403 });
  if (!coreEnabled()) return Response.json({ core: "off" });
  try {
    const group = await readGroup();
    const key = group.openBy[person.id] ?? group.open ?? "home";
    const [book, ledger] = await Promise.all([readCompany(person.id), readLedger()]);
    return Response.json({ core: "on", company: key, ...(await reconcile({ key, name: book.name, ownerName: "The owner" }, ledger)) });
  } catch {
    return Response.json({ error: "The core database did not answer." }, { status: 503 });
  }
}

// Owner-only: copy the owner decisions the mirror missed (made before it was on). Nothing in the live book changes.
export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.role !== "chairman") return Response.json({ error: "Only the owner can run this." }, { status: 403 });
  if (!coreEnabled()) return Response.json({ core: "off" });
  try {
    const group = await readGroup();
    const key = group.openBy[person.id] ?? group.open ?? "home";
    const [book, ledger] = await Promise.all([readCompany(person.id), readLedger()]);
    return Response.json({ core: "on", company: key, ...(await backfill({ key, name: book.name, ownerName: "The owner" }, ledger, listedPayments())) });
  } catch {
    return Response.json({ error: "The core database did not answer." }, { status: 503 });
  }
});
