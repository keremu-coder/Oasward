import { claimOwner, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { code?: string; setup?: string } | null;
  const result = await claimOwner(body?.code ?? "", body?.setup ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: result.locked ? 429 : 403 });
  return Response.json(
    { step: result.step, secret: result.secret, backups: result.backups },
    { headers: { "set-cookie": result.cookie } },
  );
});
