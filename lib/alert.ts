import { createPrivateKey, sign } from "node:crypto";

const PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

/** A phone alert may go only to a known push service. Any other address is refused, including a private network. */
export function pushHostOk(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  if (host === "notify.windows.com" || host.endsWith(".notify.windows.com")) return true;
  return PUSH_HOSTS.has(host);
}

export function freshAlertIds(before: { id: string }[], after: { id: string }[]): string[] {
  const seen = new Set(before.map((item) => item.id));
  return after.map((item) => item.id).filter((id) => !seen.has(id));
}

export function publicPoint(der: Buffer): string {
  const point = der.subarray(-65);
  if (point.length !== 65 || point[0] !== 4) throw new Error("The alert key is not a phone key.");
  return point.toString("base64url");
}

function jose(der: Buffer): Buffer {
  let offset = der[1] < 128 ? 2 : 2 + (der[1] & 0x7f);
  const read = () => {
    if (der[offset] !== 0x02) throw new Error("The alert signature did not form.");
    const length = der[offset + 1];
    const bytes = der.subarray(offset + 2, offset + 2 + length);
    offset += 2 + length;
    const trimmed = bytes[0] === 0 ? bytes.subarray(1) : bytes;
    const out = Buffer.alloc(32);
    trimmed.copy(out, 32 - trimmed.length);
    return out;
  };
  return Buffer.concat([read(), read()]);
}

/** A short-lived pass the phone networks accept. The bill amount is not in it. */
export function vapidJwt(pem: string, audience: string, subject: string, now = Math.floor(Date.now() / 1000)): string {
  const header = Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({ aud: audience, exp: now + 12 * 60 * 60, sub: subject })).toString("base64url");
  const signed = `${header}.${body}`;
  const der = sign("sha256", Buffer.from(signed), { key: createPrivateKey(pem), dsaEncoding: "der" });
  return `${signed}.${jose(der).toString("base64url")}`;
}
