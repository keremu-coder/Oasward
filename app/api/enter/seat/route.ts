import { changeOwnCode, giveCode, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { id?: string; code?: string; current?: string } | null;
  if (body?.id === "ceo") {
    const changed = await changeOwnCode(request, body.current ?? "", body.code ?? "");
    if ("error" in changed) return Response.json({ error: changed.error }, { status: changed.locked ? 429 : 403 });
    return Response.json({ ok: true });
  }
  const result = await giveCode(request, body?.id ?? "", body?.code ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  return Response.json({ ok: true });
});
