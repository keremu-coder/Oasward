import { finishSignIn, readWait, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { code?: string } | null;
  const result = await finishSignIn(readWait(request), body?.code ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: result.locked ? 429 : 401 });
  const headers = new Headers();
  for (const cookie of result.cookies) headers.append("set-cookie", cookie);
  if ("step" in result) return Response.json({ step: result.step, canSkip: result.canSkip, note: result.note }, { headers });
  return Response.json({ person: result.person, note: result.note }, { headers });
});
