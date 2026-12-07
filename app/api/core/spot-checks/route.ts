import { draw, list, record } from "@/lib/spotchecks.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Signed-in seats only. The database decides who may draw (owner, auditor), who may check, and that nobody checks a payment they took part in.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const out = await list(found.ctx.company, found.ctx.me);
  if ("error" in out) return Response.json({ error: out.error }, { status: 403, headers: { "cache-control": "no-store" } });
  return Response.json({ ...out, permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
}

export const POST = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { count?: unknown } | null;
  const out = await draw(found.ctx.company, found.ctx.me, body?.count);
  if ("error" in out) return Response.json({ error: out.error }, { status: 400 });
  return Response.json({ ok: true, drawn: out.drawn }, { headers: { "cache-control": "no-store" } });
});

export const PUT = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { id?: unknown; result?: unknown; note?: unknown } | null;
  if (!body) return Response.json({ error: "That did not arrive. Try again." }, { status: 400 });
  const out = await record(found.ctx.company, found.ctx.me, body.id, body.result, body.note);
  if ("error" in out) return Response.json({ error: out.error }, { status: 400 });
  return Response.json({ ok: true });
});
