import { changeApprovalLimit, readApprovalLimit } from "@/lib/policy.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// The owner and auditors read the approval limit and its history.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("audit.read") && !found.ctx.permissions.includes("policy.change")) return Response.json({ error: "Only the owner or an auditor can see this." }, { status: 403 });
  try {
    return Response.json({ limit: await readApprovalLimit(found.ctx.company, found.ctx.me), canChange: found.ctx.permissions.includes("policy.change") }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}

// The owner changes the limit. The database decides: a lower limit applies at once, a higher one after 24 hours.
export const POST = serial(async (request: Request) => {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  if (!found.ctx.permissions.includes("policy.change")) return Response.json({ error: "Only the owner can change the approval limit." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "That did not arrive. Try again." }, { status: 400 });
  const result = await changeApprovalLimit(found.ctx.company, found.ctx.me, { naira: body.naira, reason: body.reason });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json(result);
});
