import { refuseCrossSite } from "@/lib/door.server";
import { viewAsWitness } from "@/lib/witness.server";
import { serial } from "@/lib/store";

// Open to anyone holding a witness link, on purpose: an outside person with no sign-in reads the owner-override list here. Read-only. Every bad link gets the
// same answer. The flood guard in serial() counts requests per source before anything is read, and the database locks after 20 wrong secrets an hour.
export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { company?: unknown; secret?: unknown } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const out = await viewAsWitness({ company: body.company, secret: body.secret });
  if ("error" in out) return Response.json({ error: out.error }, { status: 400, headers: { "cache-control": "no-store" } });
  return Response.json(out.view, { headers: { "cache-control": "no-store" } });
});
