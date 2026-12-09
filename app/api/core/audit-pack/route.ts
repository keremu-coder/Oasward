import { auditPack } from "@/lib/auditpack.server";
import { seatCore } from "@/lib/seatcore.server";

// The audit trail as a file that can be checked offline. Read only. The owner or an auditor may download it; each page holds up to 20,000 records.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("audit.read")) return Response.json({ error: "Only the owner or an auditor can download the audit trail." }, { status: 403 });
  const after = Number(new URL(request.url).searchParams.get("after") ?? "0");
  try {
    const pack = await auditPack(found.ctx.company, Number.isFinite(after) ? after : 0);
    return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), ...pack }, null, 1), {
      headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="oasward-audit-trail.json"', "cache-control": "no-store" },
    });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}
