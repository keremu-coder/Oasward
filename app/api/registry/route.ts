import { decideRegistration, makeInvite, refuseCrossSite, registryView, resetCeoCode, startRegisteredCompany } from "@/lib/door.server";
import { tellOwnerText } from "@/lib/alert.server";
import { serial } from "@/lib/store";

// Company registrations, for the owner of this install only. Reading the list, inviting, deciding and starting a company
// all need the owner signed in. Approving also needs the owner code typed again.

function tell(text: string): void {
  void tellOwnerText("home", text).catch(() => undefined);
}

export async function GET(request: Request) {
  const view = await registryView(request);
  if ("error" in view) return Response.json({ error: view.error }, { status: 403 });
  return Response.json(view, { headers: { "cache-control": "no-store" } });
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as {
    action?: string;
    id?: string;
    company?: string;
    ceoName?: string;
    contact?: string;
    code?: string;
    note?: string;
    temporary?: string;
  } | null;

  if (body?.action === "invite") {
    const made = await makeInvite(request, { company: body.company, ceoName: body.ceoName, contact: body.contact });
    if ("error" in made) return Response.json({ error: made.error }, { status: 403 });
    tell("An invitation for a company was made. If this was not you, open Oasward and revoke it.");
    return Response.json({ id: made.id, code: made.code, expiresAt: made.expiresAt }, { headers: { "cache-control": "no-store" } });
  }
  if (body?.action === "approve" || body?.action === "reject" || body?.action === "revoke") {
    const done = await decideRegistration(request, String(body.id ?? ""), body.action, String(body.code ?? ""), String(body.note ?? ""));
    if ("error" in done) return Response.json({ error: done.error }, { status: done.locked ? 429 : 403 });
    return Response.json({ ok: true, status: done.status });
  }
  if (body?.action === "start") {
    const started = await startRegisteredCompany(request, String(body.id ?? ""));
    if ("error" in started) return Response.json({ error: started.error }, { status: 403 });
    return Response.json({ ok: true, companyId: started.companyId, signIn: started.signIn });
  }
  if (body?.action === "reset-ceo") {
    const done = await resetCeoCode(request, String(body.id ?? ""), String(body.code ?? ""), String(body.temporary ?? ""));
    if ("error" in done) return Response.json({ error: done.error }, { status: done.locked ? 429 : 403 });
    tell("A temporary sign-in code was set for a company's chief executive. If this was not you, change your owner code.");
    return Response.json({ ok: true });
  }
  return Response.json({ error: "Nothing to do." }, { status: 400 });
});
