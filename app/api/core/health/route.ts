import { coreEnabled, coreHealth } from "@/lib/core.server";
import { liveSeat, readCookie, refuseCrossSite } from "@/lib/door.server";

// Owner-only check that the app can reach the core database with its two restricted logins.
export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (person.role !== "chairman") return Response.json({ error: "Only the owner can run this check." }, { status: 403 });
  if (!coreEnabled()) return Response.json({ core: "off" });
  return Response.json({ core: "on", ...(await coreHealth()) });
}
