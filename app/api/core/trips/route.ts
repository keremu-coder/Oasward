import { deliverTrip, loadTrip, overview, planTrip, startTrip, planStockTrip } from "@/lib/logistics.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Trips and waybills. The database decides who may do what and that planner, loader, driver and receiver are four different people.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ ...(await overview(found.ctx.company, found.ctx.me, found.ctx.permissions.includes("trip.watch"))), permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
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
    body.action === "plan" ? await planTrip(company, me, { asset: body.asset, origin: body.origin, destination: body.destination, cargo: body.cargo, qty: body.qty })
    : body.action === "stocktrip" ? await planStockTrip(company, me, { asset: body.asset, origin: body.origin, destination: body.destination, issue: body.issue })
    : body.action === "load" ? await loadTrip(company, me, body.trip, body.qty, body.seal)
    : body.action === "start" ? await startTrip(company, me, body.trip, body.seal)
    : body.action === "deliver" ? await deliverTrip(company, me, body.trip, body.qty, body.sealIntact, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
