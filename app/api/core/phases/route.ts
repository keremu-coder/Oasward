import { decidePhase, overview, proposePhase, tagCost } from "@/lib/phases.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. A project manager sees the projects he manages; seats that may watch projects see all. (A convenience view; the database decides who may act.)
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
    body.action === "propose" ? await proposePhase(company, me, { project: body.project, code: body.code, name: body.name, naira: body.naira })
    : body.action === "decide" ? await decidePhase(company, me, body.id, body.decision, body.reason)
    : body.action === "tag" ? await tagCost(company, me, body.cost, body.phase)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
