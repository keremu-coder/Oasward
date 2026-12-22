import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { faceCheck, faceOptions, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const result = await faceOptions(request);
  if ("error" in result) return Response.json({ error: result.error }, { status: 401 });
  return Response.json({ step: result.step, options: result.options, canSkip: result.canSkip }, { headers: { "set-cookie": result.cookie } });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as {
    response?: RegistrationResponseJSON | AuthenticationResponseJSON;
    home?: boolean;
    skip?: boolean;
    proof?: string;
  } | null;
  if (body?.skip) {
    const skipped = await faceCheck(request, {} as RegistrationResponseJSON, false, true);
    if ("error" in skipped) return Response.json({ error: skipped.error }, { status: 401 });
    const h = new Headers();
    for (const cookie of skipped.cookies) h.append("set-cookie", cookie);
    return Response.json({ person: skipped.person }, { headers: h });
  }
  if (!body?.response) return Response.json({ error: "The device did not answer." }, { status: 400 });
  const result = await faceCheck(request, body.response, Boolean(body.home), false, typeof body.proof === "string" ? body.proof : "");
  if ("error" in result) return Response.json({ error: result.error, locked: "locked" in result ? result.locked : undefined }, { status: 401 });
  const headers = new Headers();
  for (const cookie of result.cookies) headers.append("set-cookie", cookie);
  return Response.json({ person: result.person, notice: "notice" in result ? result.notice : undefined }, { headers });
});
