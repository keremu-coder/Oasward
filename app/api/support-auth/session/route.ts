import { refuseCrossSite } from "@/lib/door.server";
import { supportSession } from "@/lib/support-auth.server";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  try {
    const result = await supportSession(request);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: { "cache-control": "no-store" } });
    if (!("session" in result)) return Response.json({ error: "The support session is unavailable." }, { status: 503, headers: { "cache-control": "no-store" } });
    return Response.json({ session: result.session }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The support session could not be checked." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
