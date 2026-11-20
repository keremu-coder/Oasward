import { seatCore } from "@/lib/seatcore.server";
import { listFlags, sayWhy } from "@/lib/watch.server";

// The owner and auditors. Flags about suppliers. Read only.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("audit.read")) return Response.json({ error: sayWhy(new Error("permission_denied")) }, { status: 403 });
  try {
    return Response.json({ flags: await listFlags(found.ctx.company, found.ctx.me) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: sayWhy(error) }, { status: 503 });
  }
}
