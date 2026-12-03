import { refuseCrossSite } from "@/lib/door.server";
import { supportRegistrationOptions } from "@/lib/support-auth.server";

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = await request.json().catch(() => null) as { invitation?: string } | null;
  if (typeof body?.invitation !== "string" || !body.invitation.trim()) return Response.json({ error: "The invitation is missing." }, { status: 400, headers: { "cache-control": "no-store" } });
  try {
    const result = await supportRegistrationOptions(request, body.invitation);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: { "cache-control": "no-store" } });
    if (!("options" in result)) return Response.json({ error: "Enrollment options are unavailable." }, { status: 503, headers: { "cache-control": "no-store" } });
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append("set-cookie", result.cookie);
    return Response.json({ options: result.options }, { headers });
  } catch {
    return Response.json({ error: "Support enrollment is not configured." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
