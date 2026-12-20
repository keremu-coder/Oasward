import { recordSeatRefusal } from "@/lib/seatrefusal.server";
import { alertKey, mailLimit, mailReady, textReady, tryMail, warnMoved } from "@/lib/alert.server";
import { pushHostOk } from "@/lib/alert";
import { alertCompany, confirmCompanyOwnerPhone, isCompanyOwner, liveSeat, readAlertDoor, readCookie, refuseCrossSite, writeAlertDoor, type PhoneAlert, scopeOf } from "@/lib/door.server";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  const key = await alertKey();
  if (!isCompanyOwner(person)) return Response.json({ publicKey: key.raw, mail: mailReady(), text: textReady() });
  const door = await readAlertDoor(await alertCompany(person.id, scopeOf(person)));
  return Response.json({ publicKey: key.raw, email: door.email, sms: door.sms, phones: door.phones.length, mail: mailReady(), text: textReady(), limit: mailLimit() });
}

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (!isCompanyOwner(person)) {
    await recordSeatRefusal(person, "alert_settings");
    return Response.json({ error: "Only this company's owner can set its alerts." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }; email?: string; sms?: string; code?: string; test?: boolean } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const confirmed = await confirmCompanyOwnerPhone(request, body.code ?? "");
  if ("error" in confirmed) return Response.json({ error: confirmed.error }, { status: confirmed.locked ? 429 : 401 });
  const company = await alertCompany(person.id, scopeOf(person));
  const door = await readAlertDoor(company);
  if (body.test === true) {
    if (!door.email) return Response.json({ error: "Keep an address first." }, { status: 400 });
    const sent = await tryMail(door.email);
    if ("error" in sent) return Response.json({ error: sent.error }, { status: 502 });
    return Response.json({ ok: true });
  }
  if (body.subscription?.endpoint) {
    const phone: PhoneAlert = {
      endpoint: body.subscription.endpoint,
      p256dh: body.subscription.keys?.p256dh ?? "",
      auth: body.subscription.keys?.auth ?? "",
    };
    if (!pushHostOk(phone.endpoint)) return Response.json({ error: "This phone did not give a usable alert." }, { status: 400 });
    const phones = [phone, ...door.phones.filter((item) => item.endpoint !== phone.endpoint)].slice(0, 5);
    await writeAlertDoor({ ...door, phones }, company);
    return Response.json({ ok: true, phones: phones.length });
  }
  const next = {
    ...door,
    email: typeof body.email === "string" ? body.email : door.email,
    sms: typeof body.sms === "string" ? body.sms : door.sms,
  };
  await writeAlertDoor(next, company);
  await warnMoved(door, next).catch(() => undefined);
  const saved = await readAlertDoor(company);
  return Response.json({ ok: true, email: saved.email, sms: saved.sms, mail: mailReady(), text: textReady() });
}
