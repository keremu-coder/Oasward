import { closeHire, confirmDays, decideClaim, decideHire, logDays, overview, proposeHire, submitClaim } from "@/lib/hires.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Hired equipment and subcontractors. The database decides who may do what and that each step is a different person. No money moves here.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ ...(await overview(found.ctx.company, found.ctx.me)), permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}

export const POST = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const { company, me } = found.ctx;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "That did not arrive. Try again." }, { status: 400 });
  const result =
    body.action === "propose" ? await proposeHire(company, me, { project: body.project, supplier: body.supplier, kind: body.kind, description: body.description, unit: body.unit, naira: body.naira, units: body.units })
    : body.action === "decide" ? await decideHire(company, me, body.id, body.decision, body.reason)
    : body.action === "close" ? await closeHire(company, me, body.id)
    : body.action === "log" ? await logDays(company, me, { agreement: body.agreement, date: body.date, units: body.units, note: body.note })
    : body.action === "confirm" ? await confirmDays(company, me, body.id, body.decision)
    : body.action === "claim" ? await submitClaim(company, me, { agreement: body.agreement, units: body.units, invoice: body.invoice })
    : body.action === "certify" ? await decideClaim(company, me, body.id, body.decision, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
