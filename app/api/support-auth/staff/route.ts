import { refuseCrossSite } from "@/lib/door.server";
import { staffCancelInvite, staffInvite, staffOverview, staffRevokePasskey, staffSetStatus, type StaffResult } from "@/lib/support-staff.server";

const NO_STORE = { "cache-control": "no-store" };
function answer<T>(result: StaffResult<T>): Response {
  if (result.ok) return Response.json({ ok: true, value: result.value }, { headers: NO_STORE });
  return Response.json({ error: result.error, stale: result.stale === true }, { status: result.status, headers: NO_STORE });
}

// Staff administration. Reading needs a live staff session. Every change needs a passkey check in the last 10 minutes (enforced in the database).
export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  return answer(await staffOverview(request));
}

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string") return Response.json({ error: "Say what to do." }, { status: 400, headers: NO_STORE });
  switch (body.action) {
    case "invite": return answer(await staffInvite(request, { email: body.email, displayName: body.displayName, hours: body.hours, sendEmail: body.sendEmail }));
    case "cancel": return answer(await staffCancelInvite(request, body.id));
    case "status": return answer(await staffSetStatus(request, body.id, body.status));
    case "remove_passkey": return answer(await staffRevokePasskey(request, body.credentialId));
    default: return Response.json({ error: "That action is not known." }, { status: 400, headers: NO_STORE });
  }
}
