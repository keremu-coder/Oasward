import { addSeat, dropSeat, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { name?: string; role?: string } | null;
  const result = await addSeat(request, body?.name ?? "", body?.role ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  return Response.json(result);
});

export const DELETE = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { id?: string } | null;
  const result = await dropSeat(request, body?.id ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  return Response.json({ ok: true });
});
