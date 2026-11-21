import { addNote, closeCase, openCase, overview } from "@/lib/insight.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. Findings that cross modules (audit seats only) and investigation cases. The database decides who may open, note and close.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ ...(await overview(found.ctx.company, found.ctx.me, found.ctx.permissions.includes("audit.read"))), permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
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
    body.action === "open" ? await openCase(company, me, { rule: body.rule, subjectType: body.subjectType, subjectId: body.subjectId, title: body.title, note: body.note })
    : body.action === "note" ? await addNote(company, me, body.id, body.body)
    : body.action === "close" ? await closeCase(company, me, body.id, body.outcome, body.reason)
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
