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

async function sendMail(to: string, text: string, request: typeof fetch, subject = "Oasward"): Promise<{ ok: true } | { error: string }> {
  const key = process.env.OASWARD_MAIL_KEY;
  const from = mailFrom();
  if (!key || !from) return { error: "Mail is not connected on this server." };
  const response = key.startsWith("re_")
    ? await request("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from: `${from.name} <${from.email}>`, to: [to], subject, text }),
      }).catch(() => null)
    : await request("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ sender: { email: from.email, name: from.name }, to: [{ email: to }], subject, textContent: text }),
      }).catch(() => null);
  if (!response) return { error: "The mail service did not answer." };
  if (response.ok) return { ok: true };
  if (response.status === 403 && from.email.endsWith("resend.dev")) {
    return { error: "This from-address can mail only the Resend account. A company address was not sent." };
  }
  return { error: "The mail was not sent." };
}

/** A from-address may be `name <box@domain>`. Brevo needs the box alone. */
export function fromAddress(raw: string): { name: string; email: string } | null {
  const text = raw.trim();
  const named = /^(.*?)<([^<>\s]+@[^<>\s]+)>$/.exec(text);
  const email = (named ? named[2] : text).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const name = (named?.[1] ?? "").trim().replace(/^"|"$/g, "");
  return { name: name || "Oasward", email };
}

/** The address a red bill is sent from. The shared Resend address is replaced by this domain. */
export function mailFrom(): { name: string; email: string } | null {
  const parsed = fromAddress(process.env.OASWARD_ALERT_FROM ?? "");
  if (parsed && !parsed.email.endsWith("@resend.dev")) return parsed;
  if ((process.env.OASWARD_MAIL_KEY ?? "").startsWith("re_")) return { name: "Oasward", email: "alerts@oasward.com" };
  return parsed;
}

export function mailLimit(): string | null {
  const from = mailFrom();
  if (!from) return null;
  if (from.email.endsWith("@resend.dev")) return "This from-address can mail only the Resend account. A company address will not get a red bill until you change it.";
  return null;
}

/** One plain message with a subject, for staff mail. Returns an answer, never throws. */
export async function mailTo(to: string, subject: string, text: string, request: typeof fetch = fetch): Promise<{ ok: true } | { error: string }> {
  return sendMail(to, text, request, subject);
}

export async function tryMail(to: string): Promise<{ ok: true } | { error: string }> {
  return sendMail(to, "Oasward can reach this address. A red bill will use it. The amount is not in this message.", fetch);
}

async function sendText(to: string, text: string, request: typeof fetch): Promise<boolean> {
  const key = process.env.TERMII_API_KEY;
  const from = process.env.TERMII_SENDER;
  if (!key || !from) return false;
  const response = await request("https://api.ng.termii.com/api/sms/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to, from, sms: text, type: "plain", channel: "generic", api_key: key }),
  }).catch(() => null);
  return Boolean(response?.ok);
}

/** One note, with no amount in it. A dead phone is dropped. Mail and text leave only when their doors are connected. */
export async function tellOwner(company: string, request: typeof fetch = fetch): Promise<void> {
  await tellOwnerText(company, "A red bill needs you. Open Oasward. The amount is not in this message.", request);
}

/** The same phones, mail and text as a red bill, with a different sentence. Used when the owner's own seat is touched. */
/** What happened when the owner was told. `delivered` counts channels the provider accepted. It is the provider's answer, not proof a phone lit up. */
export type Delivery = { configured: number; delivered: number; channels: ("push" | "email" | "sms")[] };

export async function tellOwnerText(company: string, text: string, request: typeof fetch = fetch): Promise<Delivery> {
  const door = await readAlertDoor(company);
  const key = await alertKey();
  const phones: PhoneAlert[] = [];
  const channels: Delivery["channels"] = [];
  for (const phone of door.phones) {
    const result = await sendPush(phone.endpoint, key.pem, key.raw, request).catch(() => "fail" as const);
    if (result !== "gone") phones.push(phone);
    if (result === "ok") channels.push("push");
  }
  if (phones.length !== door.phones.length) await writeAlertDoor({ ...door, phones }, company);
  if (door.email && "ok" in (await sendMail(door.email, text, request).catch(() => ({ error: "x" })))) channels.push("email");
  if (door.sms && (await sendText(door.sms, text, request).catch(() => false))) channels.push("sms");
  return { configured: door.phones.length + (door.email ? 1 : 0) + (door.sms ? 1 : 0), delivered: channels.length, channels };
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
  return mailFrom() !== null && Boolean(process.env.OASWARD_MAIL_KEY);
}

export function textReady(): boolean {
  return Boolean(process.env.TERMII_API_KEY && process.env.TERMII_SENDER);
}
