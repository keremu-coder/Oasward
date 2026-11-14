import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { recoverOptions, recoverSeat, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const result = await recoverOptions(request);
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  return Response.json({ options: result.options }, { headers: { "set-cookie": result.cookie } });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as {
    response?: AuthenticationResponseJSON;
    spare?: string;
    nextCode?: string;
  } | null;
  if (!body?.response) return Response.json({ error: "The house device did not answer." }, { status: 400 });
  const result = await recoverSeat(request, body.response, body.spare ?? "", body.nextCode ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: result.locked ? 429 : 401 });
  return Response.json(
    { step: result.step, secret: result.secret, backups: result.backups },
    { headers: { "set-cookie": result.cookie } },
  );
});
