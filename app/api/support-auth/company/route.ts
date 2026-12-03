import { refuseCrossSite } from "@/lib/door.server";
import { readCompany } from "@/lib/support-read.server";

const NO_STORE = { "cache-control": "no-store" };

// Staff read of one company's counts. Needs a live staff session, a passkey check in the last 10 minutes,
// and the company's own permission. All three are checked in the database, which writes every attempt to the company's audit trail.
export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const result = await readCompany(request, { company: body?.company, scope: body?.scope, purpose: body?.purpose });
  if (result.ok) return Response.json({ ok: true, value: result.value }, { headers: NO_STORE });
  return Response.json({ error: result.error }, { status: result.status, headers: NO_STORE });
}
