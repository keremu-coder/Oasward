import { listQuality } from "@/lib/quality.server";
import { seatCore } from "@/lib/seatcore.server";

// The owner and auditors. How each rule's cases ended. Read only.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("audit.read")) return Response.json({ error: "Only the owner or an auditor can see this." }, { status: 403 });
  try {
    return Response.json({ rules: await listQuality(found.ctx.company, found.ctx.me) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}
