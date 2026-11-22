import { attachCertificate, overview, recordCertificate, setRequired } from "@/lib/certificates.server";
import { seatCore } from "@/lib/seatcore.server";
import { serial } from "@/lib/store";

// Any signed-in seat may look. The database decides who may record, attach and require certificates, and that the people differ.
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
    body.action === "require" ? await setRequired(company, me, body.item, body.required)
    : body.action === "record" ? await recordCertificate(company, me, { delivery: body.delivery, certNo: body.certNo, heatNo: body.heatNo, mill: body.mill, quantity: body.quantity })
    : body.action === "attach" ? await attachCertificate(company, me, { issue: body.issue, certificate: body.certificate, quantity: body.quantity })
    : { error: "Choose what to do." };
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true });
});
