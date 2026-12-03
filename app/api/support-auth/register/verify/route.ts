import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { refuseCrossSite } from "@/lib/door.server";
import { supportRegistrationVerify } from "@/lib/support-auth.server";

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = await request.json().catch(() => null) as { response?: RegistrationResponseJSON } | null;
  if (!body?.response) return Response.json({ error: "The passkey response is missing." }, { status: 400, headers: { "cache-control": "no-store" } });
  try {
    const result = await supportRegistrationVerify(request, body.response);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: { "cache-control": "no-store" } });
    if (!("operator" in result)) return Response.json({ error: "Enrollment did not complete." }, { status: 401, headers: { "cache-control": "no-store" } });
    const headers = new Headers({ "cache-control": "no-store" });
    for (const cookie of result.cookies) headers.append("set-cookie", cookie);
    return Response.json({ operator: result.operator }, { headers });
  } catch {
    return Response.json({ error: "The invitation could not be completed." }, { status: 401, headers: { "cache-control": "no-store" } });
  }
}
