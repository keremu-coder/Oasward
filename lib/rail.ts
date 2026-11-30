// The bank rail. Every bank step goes through one of three rails, and the rest of Oasward does not care which:
//   simulated  A demo company only. Makes a SIM- reference and always confirms what was instructed. No money exists. The database refuses a SIM-
//              reference on a real company and refuses anything but a SIM- reference on a demo company (migration 036).
//   manual     A real company with no bank connected. A person sends the payment from the bank and records its reference, and later records what
//              the statement shows. Oasward says plainly that this is not bank-verified.
//   live       A real company with a bank connected. Oasward sends the instruction, gets the reference from the bank, and later reads what the bank
//              settled, so the confirmation is the bank's figures and not a person's typing.
// To connect a bank, only `liveRail` needs the bank's real request and response shapes. Everything around it is already built and tested.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type RailMode = "simulated" | "manual" | "live";
export type Instruction = { tenant: string; payment: string; amountMinor: number; currency: string; account: string; bank: string; accountName: string };
export type Sent = { reference: string } | { error: string };
export type Settled = { amountMinor: number; account: string } | { error: string };
export type Rail = {
  mode: RailMode;
  /** What the person sees, in plain words, about how far to trust this rail. */
  label: string;
  send(instruction: Instruction): Promise<Sent>;
  settled(reference: string, instruction: Instruction): Promise<Settled>;
};

export const SIMULATED_PREFIX = "SIM-";
export const isSimulated = (reference: string | null | undefined) => String(reference ?? "").startsWith(SIMULATED_PREFIX);

export function simulatedReference(tenant: string, payment: string): string {
  return SIMULATED_PREFIX + createHash("sha256").update(`${tenant}:${payment}`).digest("hex").slice(0, 10).toUpperCase();
}

export const simulatedRail: Rail = {
  mode: "simulated",
  label: "Simulated bank. This is a demonstration. No real money moves.",
  async send(input) {
    return { reference: simulatedReference(input.tenant, input.payment) };
  },
  async settled(reference, input) {
    if (reference !== simulatedReference(input.tenant, input.payment)) return { error: "That reference was not made by the simulated bank." };
    return { amountMinor: input.amountMinor, account: input.account };
  },
};

export const manualRail: Rail = {
  mode: "manual",
  label: "No bank is connected. A person records what the bank shows. This is not verified by a bank.",
  async send() {
    return { error: "No bank is connected. Send the payment from your bank, then record the bank's reference here." };
  },
  async settled() {
    return { error: "No bank is connected. Write the amount and account the bank statement shows." };
  },
};

type Env = Record<string, string | undefined>;
type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export function liveConfigured(env: Env = process.env): boolean {
  return Boolean(env.OASWARD_BANK_URL && env.OASWARD_BANK_KEY);
}

/**
 * The connection to a real bank or payment provider. It needs OASWARD_BANK_URL and OASWARD_BANK_KEY.
 * The bank's own shapes go in the two `shape` functions below; nothing else changes when a bank is connected.
 *   send:    POST {url}/transfers   body: idempotency_key, amount_minor, currency, account_number, bank, account_name   -> { reference }
 *   settled: GET  {url}/transfers/{reference}                                                                         -> { status: "completed", amount_minor, account_number }
 */
export function liveRail(env: Env = process.env, fetcher: Fetch = fetch as unknown as Fetch): Rail {
  const base = String(env.OASWARD_BANK_URL ?? "").replace(/\/+$/, "");
  const headers = { authorization: `Bearer ${env.OASWARD_BANK_KEY ?? ""}`, "content-type": "application/json" };
  const within = () => AbortSignal.timeout(20000);
  return {
    mode: "live",
    label: "Connected to the bank. The bank's own figures confirm each payment.",
    async send(input) {
      try {
        const res = await fetcher(`${base}/transfers`, {
          method: "POST",
          headers,
          signal: within(),
          body: JSON.stringify({ idempotency_key: input.payment, amount_minor: input.amountMinor, currency: input.currency, account_number: input.account, bank: input.bank, account_name: input.accountName }),
        });
        const data = (await res.json().catch(() => ({}))) as { reference?: unknown };
        if (!res.ok || typeof data.reference !== "string" || data.reference.length < 6 || isSimulated(data.reference)) return { error: "The bank did not accept the instruction. Nothing was sent." };
        return { reference: data.reference };
      } catch {
        return { error: "The bank could not be reached. Nothing was sent. Check the payment before you try again." };
      }
    },
    async settled(reference) {
      try {
        const res = await fetcher(`${base}/transfers/${encodeURIComponent(reference)}`, { method: "GET", headers, signal: within() });
        const data = (await res.json().catch(() => ({}))) as { status?: unknown; amount_minor?: unknown; account_number?: unknown };
        if (!res.ok) return { error: "The bank has no settled record of this payment yet." };
        if (data.status !== "completed") return { error: "The bank says this payment is not completed yet." };
        const amountMinor = Number(data.amount_minor);
        const account = String(data.account_number ?? "");
        if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !/^[0-9]{10}$/.test(account)) return { error: "The bank's record was not in the form expected. Nothing was confirmed." };
        return { amountMinor, account };
      } catch {
        return { error: "The bank could not be reached. Nothing was confirmed." };
      }
    },
  };
}

/** A demo company always uses the simulated bank. A real company uses the live bank when one is connected and a person otherwise. */
export function railFor(demo: boolean, env: Env = process.env, fetcher?: Fetch): Rail {
  if (demo) return simulatedRail;
  return liveConfigured(env) ? liveRail(env, fetcher) : manualRail;
}

/** For a bank that tells Oasward by callback: the signature is HMAC-SHA256 of `${timestamp}.${rawBody}` with the shared secret, and must be recent. */
export function callbackValid(secret: string, rawBody: string, signature: string, timestamp: string, now = Date.now(), toleranceMs = 5 * 60 * 1000): boolean {
  if (!secret || !signature || !timestamp) return false;
  const sent = Number(timestamp);
  if (!Number.isFinite(sent) || Math.abs(now - sent * 1000) > toleranceMs) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature.trim().toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}
