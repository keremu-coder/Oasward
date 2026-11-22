import { morning } from "@/lib/morning.server";
import { seatCore } from "@/lib/seatcore.server";

// Any signed-in seat; the database lets only an owner, director, finance person or auditor see it. Read only.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const result = await morning(found.ctx.company, found.ctx.me);
  if ("error" in result) return Response.json({ error: result.error }, { status: 403, headers: { "cache-control": "no-store" } });
  return Response.json(result.ok, { headers: { "cache-control": "no-store" } });
}
