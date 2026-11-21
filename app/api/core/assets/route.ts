import { decideDisposal, offerHandover, overview, registerAsset, registerFromInvoice, requestDisposal, respondHandover, verify } from "@/lib/assets.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. The asset register. The database decides who may do what and that each step is a different person.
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
    body.action === "register_invoice" ? await registerFromInvoice(company, me, { invoice: body.invoice, tag: body.tag, description: body.description, category: body.category, naira: body.naira, location: body.location, custodian: body.custodian })
    : body.action === "register" ? await registerAsset(company, me, { tag: body.tag, description: body.description, category: body.category, naira: body.naira, location: body.location, custodian: body.custodian })
    : body.action === "offer" ? await offerHandover(company, me, body.asset, body.to)
    : body.action === "respond" ? await respondHandover(company, me, body.id, body.accept)
    : body.action === "verify" ? await verify(company, me, body.asset, body.location)
    : body.action === "dispose" ? await requestDisposal(company, me, body.asset, body.reason)
    : body.action === "decide" ? await decideDisposal(company, me, body.id, body.decision, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
