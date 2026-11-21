import { chargePayment, chargePayroll, close, decide, decideChange, overview, propose, requestChange, chargeStock } from "@/lib/projects.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Projects and budgets. The database decides who may do what and that each step is a different person. No money moves here.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ ...(await overview(found.ctx.company, found.ctx.me, found.ctx.permissions.includes("project.watch"))), permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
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
    body.action === "propose" ? await propose(company, me, { code: body.code, name: body.name, naira: body.naira, manager: body.manager })
    : body.action === "decide" ? await decide(company, me, body.id, body.decision, body.reason)
    : body.action === "change" ? await requestChange(company, me, body.project, body.naira, body.reason)
    : body.action === "changedecide" ? await decideChange(company, me, body.id, body.decision, body.reason)
    : body.action === "payment" ? await chargePayment(company, me, body.project, body.payment)
    : body.action === "stock" ? await chargeStock(company, me, body.project, body.issue)
    : body.action === "payroll" ? await chargePayroll(company, me, body.project, body.run, body.naira)
    : body.action === "close" ? await close(company, me, body.project)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
