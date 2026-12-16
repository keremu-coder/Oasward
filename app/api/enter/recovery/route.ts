import { cancelRecovery, clientSource, completeRecovery, makeRecoveryKey, noteOwnerNotReached, recoveryView, refuseCrossSite, startRecovery } from "@/lib/door.server";
import { tellOwnerText } from "@/lib/alert.server";
import { serial } from "@/lib/store";

// The owner recovery key. Reading the state, making the key and cancelling need the owner signed in.
// Starting and completing need no sign-in, only the key, because the owner may have lost everything.

// The message is sent before the answer goes back, not after: on a serverless host, work left running after the response can be cut off.
// It waits at most eight seconds. If no channel accepted the message, that is written to the owner's audit trail.
async function tell(text: string): Promise<void> {
  const report = await Promise.race([tellOwnerText("home", text), new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000))]).catch(() => null);
  if (report && report.delivered > 0) return;
  await noteOwnerNotReached(!report ? "the message service did not answer in time" : report.configured === 0 ? "no way to reach the owner is set up" : "every delivery channel refused it");
}

export async function GET(request: Request) {
  const view = await recoveryView(request);
  if ("error" in view) return Response.json({ error: view.error }, { status: 403 });
  return Response.json(view);
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { action?: string; code?: string; key?: string; nextCode?: string } | null;
  const source = clientSource(request);

  if (body?.action === "make") {
    const made = await makeRecoveryKey(request, String(body.code ?? ""));
    if ("error" in made) return Response.json({ error: made.error }, { status: made.locked ? 429 : 403 });
    await tell("The owner's recovery key was made or replaced. If this was not you, open Oasward now.");
    return Response.json({ key: made.key }, { headers: { "cache-control": "no-store" } });
  }
  if (body?.action === "cancel") {
    const done = await cancelRecovery(request);
    if ("error" in done) return Response.json({ error: done.error }, { status: 403 });
    return Response.json({ ok: true });
  }
  if (body?.action === "start") {
    const started = await startRecovery(String(body.key ?? ""), source);
    if ("error" in started) return Response.json({ error: started.error }, { status: started.locked ? 429 : 401 });
    await tell("Someone used the owner's recovery key. The owner seat can be taken after the waiting time unless you cancel. Open Oasward and cancel it if this was not you.");
    return Response.json({ startedAt: started.startedAt, readyAt: started.readyAt });
  }
  if (body?.action === "complete") {
    const done = await completeRecovery(String(body.key ?? ""), String(body.nextCode ?? ""), source);
    if ("error" in done) return Response.json({ error: done.error }, { status: done.locked ? 429 : 401 });
    await tell("The owner seat was taken back with the recovery key. Every old device was removed. If this was not you, contact support now.");
    return Response.json({ step: done.step, secret: done.secret, backups: done.backups }, { headers: { "set-cookie": done.cookie, "cache-control": "no-store" } });
  }
  return Response.json({ error: "Nothing to do." }, { status: 400 });
});
