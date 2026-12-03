import { refuseCrossSite } from "@/lib/door.server";
import { supportLoginOptions } from "@/lib/support-auth.server";

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  try {
    const result = await supportLoginOptions(request);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: { "cache-control": "no-store" } });
    if (!("options" in result)) return Response.json({ error: "Sign-in options are unavailable." }, { status: 503, headers: { "cache-control": "no-store" } });
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append("set-cookie", result.cookie);
    return Response.json({ options: result.options }, { headers });
  } catch {
    return Response.json({ error: "Support sign-in is not configured." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
