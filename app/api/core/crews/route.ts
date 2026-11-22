import { decideSheet, endCasual, overview, proposeCasual, submitSheet, verifyCasual } from "@/lib/crews.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Casual labour and crew sheets. The database decides who may do what and that each step is a different person. No money moves here.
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
    body.action === "propose" ? await proposeCasual(company, me, { name: body.name, trade: body.trade, naira: body.naira, bank: body.bank, account: body.account })
    : body.action === "verify" ? await verifyCasual(company, me, body.worker)
    : body.action === "end" ? await endCasual(company, me, body.worker)
    : body.action === "submit" ? await submitSheet(company, me, { project: body.project, date: body.date, lines: body.lines })
    : body.action === "decide" ? await decideSheet(company, me, body.id, body.decision, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
