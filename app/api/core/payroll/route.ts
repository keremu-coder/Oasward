import { decidePayChange, decideRun, endWorker, overview, prepare, proposeWorker, requestPayChange, verifyWorker } from "@/lib/payroll.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Workers and payroll. The database decides who may do what and that each step is a different person. No money moves here.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ ...(await overview(found.ctx.company, found.ctx.me, found.ctx.permissions.includes("payroll.watch"))), permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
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
    body.action === "propose" ? await proposeWorker(company, me, { name: body.name, title: body.title, naira: body.naira, bank: body.bank, account: body.account })
    : body.action === "verify" ? await verifyWorker(company, me, body.worker)
    : body.action === "end" ? await endWorker(company, me, body.worker)
    : body.action === "paychange" ? await requestPayChange(company, me, body.worker, body.naira, body.reason)
    : body.action === "paydecide" ? await decidePayChange(company, me, body.id, body.decision, body.reason)
    : body.action === "prepare" ? await prepare(company, me, body.month)
    : body.action === "rundecide" ? await decideRun(company, me, body.id, body.decision, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
