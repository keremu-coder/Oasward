import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";
import { createItem, decideAdjustment, decideIssue, issue, overview, receiveDelivery, recordCount, requestIssue, tagProject, valueDelivery } from "@/lib/stock.server";

// Any signed-in seat. Stock control. The database decides who may do what and that each step is a different person.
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
    body.action === "item" ? await createItem(company, me, body.name, body.unit)
    : body.action === "receive" ? await receiveDelivery(company, me, body.delivery, body.item)
    : body.action === "request" ? await requestIssue(company, me, body.item, body.qty, body.purpose)
    : body.action === "decide" ? await decideIssue(company, me, body.id, body.decision, body.reason)
    : body.action === "issue" ? await issue(company, me, body.id)
    : body.action === "value" ? await valueDelivery(company, me, body.delivery)
    : body.action === "project" ? await tagProject(company, me, body.id, body.project)
    : body.action === "count" ? await recordCount(company, me, body.item, body.qty)
    : body.action === "adjust" ? await decideAdjustment(company, me, body.id, body.decision, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
