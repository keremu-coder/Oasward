import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "crypto";
import { checkSecret } from "./secret";

const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");

function keyPair(): { privateKey: KeyObject; publicKey: KeyObject } {
  const secret = checkSecret(process.env.MAVREN_SESSION_SECRET);
  const seed = createHash("sha256").update(`oasward-certificate-v1|${secret}`).digest();
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: "der", type: "pkcs8" });
  return { privateKey, publicKey: createPublicKey(privateKey) };
}

/** The public key of this server. A bank matches the certificate against this, not against the paper alone. */
export function certificateKey(): string {
  return keyPair().publicKey.export({ format: "der", type: "spki" }).toString("base64url");
}

function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

export type CertificateFacts = {
  company: string;
  at: string;
  history: "empty" | "unsealed" | "intact" | "broken";
  lines: number;
  tip: string;
};

function bodyOf(facts: CertificateFacts, publicKey: string): string {
  const history =
    facts.history === "intact"
      ? "Every line matches the one before it."
      : facts.history === "broken"
        ? "A line does not match the one before it."
        : facts.history === "unsealed"
          ? "The history is not sealed yet."
          : "There is no history yet.";
  return [
    "Oasward security certificate",
    `Company: ${oneLine(facts.company) || "This book"}`,
    `Issued: ${oneLine(facts.at)}`,
    `History: ${facts.history}`,
    `Lines: ${facts.lines}`,
    `Tip: ${oneLine(facts.tip) || facts.history}`,
    history,
    "A session is sealed, tied to one chair, and sent only over HTTPS in production.",
    "The book is sealed with AES-256-GCM. A changed line does not open.",
    "The person who asks for a payment cannot release it.",
    "Pay and No are decided on the server.",
    `Public key: ${publicKey}`,
  ].join("\n");
}

/** Sign the facts. The signature covers every line above it, including the public key. */
export function issueCertificate(facts: CertificateFacts): string {
  const { privateKey } = keyPair();
  const body = bodyOf(facts, certificateKey());
  const signature = sign(null, Buffer.from(body), privateKey).toString("base64url");
  return `${body}\nSignature: ${signature}\n`;
}

export type CertificateRead =
  | { ok: true; company: string; history: string; issued: string }
  | { ok: false; reason: string };

/** Check a certificate against this server's key. A changed line, or another server's key, does not pass. */
export function readCertificate(text: string): CertificateRead {
  const mark = "\nSignature: ";
  const at = text.lastIndexOf(mark);
  if (at < 0) return { ok: false, reason: "This is not a certificate." };
  const body = text.slice(0, at);
  const signature = text.slice(at + mark.length).trim();
  const keyLine = body.match(/^Public key: ([A-Za-z0-9_-]+)$/m);
  const company = body.match(/^Company: (.+)$/m)?.[1] ?? "";
  const history = body.match(/^History: (empty|unsealed|intact|broken)$/m)?.[1] ?? "";
  const issued = body.match(/^Issued: (.+)$/m)?.[1] ?? "";
  if (!keyLine || !history || !/^[A-Za-z0-9_-]+$/.test(signature)) {
    return { ok: false, reason: "This is not a certificate." };
  }
  let ours = "";
  try {
    ours = certificateKey();
  } catch {
    return { ok: false, reason: "This server has no signing key. Nothing was assumed." };
  }
  if (keyLine[1] !== ours) return { ok: false, reason: "This public key is not this server's." };
  const good = verify(null, Buffer.from(body), keyPair().publicKey, Buffer.from(signature, "base64url"));
  if (!good) return { ok: false, reason: "The signature does not match. A line was changed." };
  return { ok: true, company, history, issued };
}
