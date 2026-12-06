import { senderMayAct, approvePayment, confirmFromRail, confirmPayment, sendThroughRail, instructPayment, matchInvoice, overview, reconcilePayment, recordBankReference, resolveMismatch, rejectPayment, requestPayment, submitInvoice } from "@/lib/payables.server";
import { whoAmI } from "@/lib/people.server";
import { seatCore } from "@/lib/seatcore.server";

// Any signed-in seat. Invoices, the three-way match and payments. The database decides who may do what and that each step is a different person.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  try {
    return Response.json({ ...(await overview(found.ctx.company, found.ctx.me)), permissions: found.ctx.permissions }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const { company, key, me, permissions } = found.ctx;
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!form || !(file instanceof File)) return Response.json({ error: "Attach the supplier's invoice." }, { status: 400 });
    if (file.size > 2_500_000) return Response.json({ error: "The file is too big. Keep it under 2.5 MB (take the photo at a lower quality)." }, { status: 413 });
    const done = await submitInvoice(company, key, me, {
      order: form.get("order"), invoiceNo: form.get("invoiceNo"), quantity: form.get("quantity"), naira: form.get("naira"), accountNo: form.get("accountNo"),
      name: file.name, mime: file.type, bytes: Buffer.from(await file.arrayBuffer()),
    });
    if ("error" in done) return Response.json({ error: done.error }, { status: 400 });
    return Response.json({ ok: true });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "That did not arrive. Try again." }, { status: 400 });
  let result;
  if (body.action === "bank") {
    // The bank step is recorded by the company's system identity. Only a seat that may instruct payments can ask for it.
    if (!permissions.includes("payment.instruct")) return Response.json({ error: "Your seat cannot do this step." }, { status: 403 });
    const duty = await senderMayAct(company, me, body.payment);
    if ("error" in duty) return Response.json({ error: duty.error }, { status: 403 });
    const system = await whoAmI(company, { id: "_system", name: "Oasward bank steps", role: "system", companyKey: key });
    result = "error" in system ? system : await recordBankReference(company, system.identity, body.payment, body.reference, me);
  } else if (body.action === "send") {
    // Sends through the rail: the simulated bank for a demo, the connected bank for a live company. Same seat rule as recording a reference by hand.
    if (!permissions.includes("payment.instruct")) return Response.json({ error: "Your seat cannot do this step." }, { status: 403 });
    const duty = await senderMayAct(company, me, body.payment);
    if ("error" in duty) return Response.json({ error: duty.error }, { status: 403 });
    const system = await whoAmI(company, { id: "_system", name: "Oasward bank steps", role: "system", companyKey: key });
    result = "error" in system ? system : await sendThroughRail(company, system.identity, body.payment, me);
  } else if (body.action === "confirm-from-bank") {
    result = await confirmFromRail(company, me, body.payment);
  } else {
    result =
      body.action === "match" ? await matchInvoice(company, me, body.invoice)
      : body.action === "request" ? await requestPayment(company, me, body.invoice)
      : body.action === "approve" ? await approvePayment(company, me, body.payment, body.reason)
      : body.action === "reject" ? await rejectPayment(company, me, body.payment, body.reason)
      : body.action === "instruct" ? await instructPayment(company, me, body.payment)
      : body.action === "confirm" ? await confirmPayment(company, me, body.payment, { naira: body.naira, accountNo: body.accountNo })
      : body.action === "reconcile" ? await reconcilePayment(company, me, body.payment)
      : body.action === "resolve" ? await resolveMismatch(company, me, body.payment, { outcome: body.outcome, note: body.note })
      : { error: "Choose what to do." };
  }
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true, state: "state" in result ? result.state : undefined });
}
