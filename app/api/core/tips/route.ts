import { handleTip, listTips, makeLink } from "@/lib/tips.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Signed-in seats only. The database decides who may read and handle tips (owner, auditor) and who may make the link (owner).
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const out = await listTips(found.ctx.company, found.ctx.me);
  if ("error" in out) return Response.json({ error: out.error }, { status: 403, headers: { "cache-control": "no-store" } });
  return Response.json({ ...out, permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
}

export const POST = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const out = await makeLink(found.ctx.company, found.ctx.me);
  if ("error" in out) return Response.json({ error: out.error }, { status: 400 });
  return Response.json({ ok: true, path: out.path }, { headers: { "cache-control": "no-store" } });
});

export const PUT = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as { id?: unknown; state?: unknown; outcome?: unknown; note?: unknown } | null;
  if (!body) return Response.json({ error: "That did not arrive. Try again." }, { status: 400 });
  const out = await handleTip(found.ctx.company, found.ctx.me, body.id, body.state, body.outcome, body.note);
  if ("error" in out) return Response.json({ error: out.error }, { status: 400 });
  return Response.json({ ok: true });
});
