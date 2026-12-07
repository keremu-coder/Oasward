import { refuseCrossSite } from "@/lib/door.server";
import { submitTip } from "@/lib/tips.server";
import { serial } from "@/lib/store";

// Open to anyone holding a company's private tip link, on purpose: staff who have no sign-in send a tip here. It keeps no sender (no name, address,
// cookie or time of day). Every bad link gets the same answer. The flood guard in serial() counts requests per source before anything is read.
export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { company?: unknown; secret?: unknown; category?: unknown; body?: unknown } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const done = await submitTip({ company: body.company, secret: body.secret, category: body.category, body: body.body });
  if ("error" in done) return Response.json({ error: done.error }, { status: done.status, headers: { "cache-control": "no-store" } });
  return Response.json({ ok: true, message: "Thank you. Your tip was received. Nobody can see who sent it." }, { headers: { "cache-control": "no-store" } });
});
