import { createBudget, decideRequest, overview, recordQuote, submitRequest } from "@/lib/purchasing.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Budgets, requests to buy, and supplier quotations. The database decides who may do what.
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
  const { company, key, me } = found.ctx;
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) return Response.json({ error: "Attach the quotation." }, { status: 400 });
    if (file.size > 2_500_000) return Response.json({ error: "The file is too big. Keep it under 2.5 MB (take the photo at a lower quality)." }, { status: 413 });
    const done = await recordQuote(company, key, me, {
      requisition: form.get("requisition"), supplier: form.get("supplier"), naira: form.get("naira"), validUntil: form.get("validUntil"),
      name: file.name, mime: file.type, bytes: Buffer.from(await file.arrayBuffer()),
    });
    if ("error" in done) return Response.json({ error: done.error }, { status: 400 });
    return Response.json({ ok: true });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "That did not arrive. Try again." }, { status: 400 });
  const result =
    body.action === "budget" ? await createBudget(company, me, { name: body.name, naira: body.naira, from: body.from, to: body.to })
    : body.action === "request" ? await submitRequest(company, me, { description: body.description, naira: body.naira, budget: body.budget })
    : body.action === "decide" ? await decideRequest(company, me, body.id, body.decision, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
