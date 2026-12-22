import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { awayOptions, awaySave, refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const result = await awayOptions(request);
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  return Response.json({ options: result.options }, { headers: { "set-cookie": result.cookie } });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { response?: RegistrationResponseJSON } | null;
  if (!body?.response) return Response.json({ error: "The device did not answer." }, { status: 400 });
  const result = await awaySave(request, body.response);
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  const headers = new Headers({ "set-cookie": result.cookie });
  if (result.seat) headers.append("set-cookie", result.seat);
  return Response.json({ ok: true }, { headers });
});
