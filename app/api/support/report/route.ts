import { liveSeat, readCookie, refuseCrossSite } from "@/lib/door.server";
import { supportReport } from "@/lib/diagnostics.server";

// Owner-only. A report with counts and yes/no answers that the owner can send to Oasward support. It holds no customer content.
export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.role !== "chairman") return Response.json({ error: "Only the owner can make this report." }, { status: 403 });
  try {
    return Response.json(await supportReport(person), { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The report could not be made." }, { status: 500 });
  }
}
