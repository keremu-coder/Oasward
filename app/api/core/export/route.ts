import { exportCompany } from "@/lib/export.server";
import { seatCore } from "@/lib/seatcore.server";

// The owner downloads the company's records. Read only; no step-up because nothing can be changed, but only the owner's seat may ask.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("policy.change")) return Response.json({ error: "Only the owner can download the company's records." }, { status: 403 });
  try {
    const data = await exportCompany(found.ctx.company);
    return new Response(JSON.stringify(data, null, 2), { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="oasward-records.json"', "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}
