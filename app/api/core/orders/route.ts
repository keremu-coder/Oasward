import { authorizeDelivery, createOrder, decideOrder, gateEntry, overview, receive, verifyCount } from "@/lib/orders.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Purchase orders and their delivery. The database decides who may do what and that each step is a different person.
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
    body.action === "order" ? await createOrder(company, me, { requisition: body.requisition, supplier: body.supplier, quotation: body.quotation, naira: body.naira, soleReason: body.soleReason })
    : body.action === "decide" ? await decideOrder(company, me, body.id, body.decision, body.reason)
    : body.action === "authorize" ? await authorizeDelivery(company, me, { order: body.order, qty: body.qty, orderQty: body.orderQty, expectedOn: body.expectedOn, carrier: body.carrier })
    : body.action === "gate" ? await gateEntry(company, me, body.delivery, body.vehicle, body.photo)
    : body.action === "count" ? await verifyCount(company, me, body.delivery, body.qty)
    : body.action === "receive" ? await receive(company, me, body.delivery, body.qty, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
