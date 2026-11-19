import { declareInterest, listSuppliers, proposeAccount, proposeSupplier, verifySupplier } from "@/lib/procurement.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat. List suppliers, and propose, verify, add an account, or declare a link. The database decides who may.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ suppliers: await listSuppliers(found.ctx.company, found.ctx.me), permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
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
    body.action === "propose" ? await proposeSupplier(company, me, { name: body.name, registration: body.registration, tax: body.tax })
    : body.action === "verify" ? await verifySupplier(company, me, body.supplier)
    : body.action === "account" ? await proposeAccount(company, me, { supplier: body.supplier, bank: body.bank, accountNo: body.accountNo, accountName: body.accountName })
    : body.action === "declare" ? await declareInterest(company, me, { supplier: body.supplier, relationship: body.relationship, note: body.note })
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
