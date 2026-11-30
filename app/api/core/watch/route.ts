import { seatCore } from "@/lib/seatcore.server";
import { explainFlag, listFlags, sayWhy, withdrawExplanation } from "@/lib/watch.server";
import { serial } from "@/lib/store";

// The owner and auditors. Flags about suppliers. Read only.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("audit.read")) return Response.json({ error: sayWhy(new Error("permission_denied")) }, { status: 403 });
  try {
    return Response.json({ flags: await listFlags(found.ctx.company, found.ctx.me) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: sayWhy(error) }, { status: 503 });
  }
}

// The owner explains a flag, or withdraws an explanation. The database decides who may.
export const POST = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "That did not arrive. Try again." }, { status: 400 });
  const { company, me } = found.ctx;
  const result = body.action === "explain" ? await explainFlag(company, me, { supplier: body.supplier, flag: body.flag, detail: body.detail, reason: body.reason, days: body.days })
    : body.action === "withdraw" ? await withdrawExplanation(company, me, body.id) : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
