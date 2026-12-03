import { isOwner, isPlatformOperatorInCustomerCompany, liveSeat, readCookie, refuseCrossSite } from "@/lib/door.server";
import { supportReport } from "@/lib/diagnostics.server";

// Owner-only. A report with counts and yes/no answers that the owner can send to Oasward support. It holds no customer content.
export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (!isOwner(person) || isPlatformOperatorInCustomerCompany(person)) {
    return Response.json({ error: "Return to the Oasward platform workspace before creating a support report." }, { status: 403 });
  }
  try {
    return Response.json(await supportReport(person), { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The report could not be made." }, { status: 500 });
  }
}
