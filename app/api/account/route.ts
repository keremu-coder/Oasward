import { eraseAccount, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { word?: string; book?: boolean } | null;
  const result = await eraseAccount(request, body?.word ?? "", Boolean(body?.book));
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  const headers = new Headers();
  for (const cookie of result.cookies) headers.append("set-cookie", cookie);
  return Response.json({ ok: true, kept: result.kept }, { headers });
});
