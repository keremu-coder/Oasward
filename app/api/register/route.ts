import { clientSource, redeemInvite, refuseCrossSite } from "@/lib/door.server";
import { tellOwnerText } from "@/lib/alert.server";
import { serial } from "@/lib/store";

// The person a company invited uses the invitation here. No sign-in: they have none yet. A wrong invitation, a wrong contact
// and a used invitation get the same answer, and wrong tries are counted against the address they came from.

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { code?: string; company?: string; ceoName?: string; contact?: string; rc?: string; ceoCode?: string } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const done = await redeemInvite(
    { code: body.code, company: body.company, ceoName: body.ceoName, contact: body.contact, rc: body.rc, ceoCode: body.ceoCode },
    clientSource(request),
  );
  if ("error" in done) return Response.json({ error: done.error }, { status: done.locked ? 429 : 400 });
  void tellOwnerText("home", `${done.company} has used its invitation and is waiting for you. Open Oasward, check who they are, then approve or reject.`).catch(() => undefined);
  return Response.json({ ok: true, message: "Thank you. Your registration is waiting for the owner. Nothing is open until it is approved." });
});
