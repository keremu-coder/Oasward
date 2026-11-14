import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { faceCheck, faceOptions, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const result = await faceOptions(request);
  if ("error" in result) return Response.json({ error: result.error }, { status: 401 });
  return Response.json({ step: result.step, options: result.options }, { headers: { "set-cookie": result.cookie } });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as {
    response?: RegistrationResponseJSON | AuthenticationResponseJSON;
    home?: boolean;
  } | null;
  if (!body?.response) return Response.json({ error: "The device did not answer." }, { status: 400 });
  const result = await faceCheck(request, body.response, Boolean(body.home));
  if ("error" in result) return Response.json({ error: result.error }, { status: 401 });
  const headers = new Headers();
  for (const cookie of result.cookies) headers.append("set-cookie", cookie);
  return Response.json({ person: result.person }, { headers });
});
