import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { refuseCrossSite } from "@/lib/door.server";
import { staffPasskeyOptions, staffPasskeyVerify } from "@/lib/support-staff.server";

const NO_STORE = { "cache-control": "no-store" };

// Adding a passkey to your own staff account: step "options" then step "verify".
export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { step?: unknown; response?: RegistrationResponseJSON } | null;
  const headers = new Headers(NO_STORE);
  if (body?.step === "options") {
    const result = await staffPasskeyOptions(request);
    if (!result.ok) return Response.json({ error: result.error, stale: result.stale === true }, { status: result.status, headers });
    if (result.cookie) headers.append("set-cookie", result.cookie);
    return Response.json({ options: result.value }, { headers });
  }
  if (body?.step === "verify" && body.response) {
    const result = await staffPasskeyVerify(request, body.response);
    if (!result.ok) return Response.json({ error: result.error, stale: result.stale === true }, { status: result.status, headers });
    if (result.cookie) headers.append("set-cookie", result.cookie);
    return Response.json({ ok: true }, { headers });
  }
  return Response.json({ error: "Say which step." }, { status: 400, headers });
}
