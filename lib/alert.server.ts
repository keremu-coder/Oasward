import { generateKeyPairSync } from "node:crypto";
import { SUPPORT_EMAIL } from "./brand";
import { freshAlertIds, publicPoint, pushHostOk, vapidJwt } from "./alert";
import { readAlertDoor, readVapid, writeAlertDoor, writeVapid, type PhoneAlert } from "./door.server";

const SUBJECT = `mailto:${SUPPORT_EMAIL}`;

export async function alertKey(): Promise<{ pem: string; raw: string }> {
  const stored = await readVapid();
  if (stored) return stored;
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const made = {
    pem: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    raw: publicPoint(pair.publicKey.export({ type: "spki", format: "der" })),
  };
  await writeVapid(made);
  return made;
}

export async function sendPush(endpoint: string, pem: string, raw: string, request: typeof fetch = fetch): Promise<"ok" | "gone" | "fail"> {
  if (!pushHostOk(endpoint)) return "fail";
  let audience = "";
  try {
    audience = new URL(endpoint).origin;
  } catch {
    return "fail";
  }
  const response = await request(endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${vapidJwt(pem, audience, SUBJECT)}, k=${raw}`,
      TTL: "86400",
      Urgency: "high",
    },
  });
  if (response.status === 404 || response.status === 410) return "gone";
  return response.ok ? "ok" : "fail";
}

async function sendMail(to: string, text: string, request: typeof fetch): Promise<void> {
  const key = process.env.OASWARD_MAIL_KEY;
  const from = process.env.OASWARD_ALERT_FROM;
  if (!key || !from) return;
  if (key.startsWith("re_")) {
    await request("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: "Oasward", text }),
    });
    return;
  }
  await request("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ sender: { email: from }, to: [{ email: to }], subject: "Oasward", textContent: text }),
  });
}

async function sendText(to: string, text: string, request: typeof fetch): Promise<void> {
  const key = process.env.TERMII_API_KEY;
  const from = process.env.TERMII_SENDER;
  if (!key || !from) return;
  await request("https://api.ng.termii.com/api/sms/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to, from, sms: text, type: "plain", channel: "generic", api_key: key }),
  });
}

/** One note, with no amount in it. A dead phone is dropped. Mail and text leave only when their doors are connected. */
export async function tellOwner(company: string, request: typeof fetch = fetch): Promise<void> {
  const door = await readAlertDoor(company);
  const key = await alertKey();
  const text = "A red bill needs you. Open Oasward. The amount is not in this message.";
  const phones: PhoneAlert[] = [];
  for (const phone of door.phones) {
    const result = await sendPush(phone.endpoint, key.pem, key.raw, request).catch(() => "fail" as const);
    if (result !== "gone") phones.push(phone);
  }
  if (phones.length !== door.phones.length) await writeAlertDoor({ ...door, phones }, company);
  if (door.email) await sendMail(door.email, text, request).catch(() => undefined);
  if (door.sms) await sendText(door.sms, text, request).catch(() => undefined);
}

export async function tellIfNew(company: string, before: { id: string }[], after: { id: string }[]): Promise<void> {
  if (freshAlertIds(before, after).length === 0) return;
  await tellOwner(company);
}

export async function warnMoved(previous: { email: string; sms: string }, next: { email: string; sms: string }): Promise<void> {
  const text = "Where a red bill is sent was changed. If this was not you, open Oasward and set it back. The amount is not in this message.";
  if (previous.email && previous.email !== next.email) await sendMail(previous.email, text, fetch).catch(() => undefined);
  if (previous.sms && previous.sms !== next.sms) await sendText(previous.sms, text, fetch).catch(() => undefined);
}

export function mailReady(): boolean {
  return Boolean(process.env.OASWARD_MAIL_KEY && process.env.OASWARD_ALERT_FROM);
}

export function textReady(): boolean {
  return Boolean(process.env.TERMII_API_KEY && process.env.TERMII_SENDER);
}
