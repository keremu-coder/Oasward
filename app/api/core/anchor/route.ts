import { checkAuditReceipt, sealAuditHead } from "@/lib/anchor.server";
import { seatCore } from "@/lib/seatcore.server";

// The owner or an auditor signs the current audit head, or checks a receipt they kept.
// The signing key is not in the database. A caller who is not signed in is refused before any of this runs.
export async function POST(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("audit.read")) return Response.json({ error: "Only the owner or an auditor can do this." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { action?: unknown; receipt?: unknown } | null;
  if (body?.action === "seal") {
    const result = await sealAuditHead(found.ctx.company);
    if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  }
  if (body?.action === "check") {
    const result = await checkAuditReceipt(found.ctx.company, body.receipt);
    if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  }
  return Response.json({ error: "Choose seal or check." }, { status: 400 });
}
