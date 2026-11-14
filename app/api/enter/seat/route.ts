import { giveCode, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { id?: string; code?: string } | null;
  const result = await giveCode(request, body?.id ?? "", body?.code ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  return Response.json({ ok: true });
});
