import { endWitness, listWitnesses, makeWitness } from "@/lib/witness.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Signed-in seats only. The database allows only the owner to name, list and end witnesses.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const out = await listWitnesses(found.ctx.company, found.ctx.me);
  if ("error" in out) return Response.json({ error: out.error }, { status: 403, headers: { "cache-control": "no-store" } });
  return Response.json(out, { headers: { "cache-control": "no-store" } });
}

export const POST = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { label?: unknown } | null;
  const out = await makeWitness(found.ctx.company, found.ctx.me, body?.label);
  if ("error" in out) return Response.json({ error: out.error }, { status: 400 });
  return Response.json({ ok: true, path: out.path }, { headers: { "cache-control": "no-store" } });
});

export const PUT = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const out = await endWitness(found.ctx.company, found.ctx.me, body?.id);
  if ("error" in out) return Response.json({ error: out.error }, { status: 400 });
  return Response.json({ ok: true });
});
