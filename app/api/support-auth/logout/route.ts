import { refuseCrossSite } from "@/lib/door.server";
import { supportLogout } from "@/lib/support-auth.server";

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  try {
    const result = await supportLogout(request);
    if (!("cookies" in result)) return Response.json({ error: "The support session could not be ended." }, { status: 503, headers: { "cache-control": "no-store" } });
    const headers = new Headers({ "cache-control": "no-store" });
    for (const cookie of result.cookies) headers.append("set-cookie", cookie);
    return Response.json({ ok: true }, { headers });
  } catch {
    return Response.json({ error: "The support session could not be ended." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
