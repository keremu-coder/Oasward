import { randomBytes, timingSafeEqual } from "node:crypto";
import { linesFromFeed } from "./books";
import type { BankLine } from "./bank";

const HOST = "https://api.withmono.com";

export function feedReady(): boolean {
  return Boolean(process.env.MONO_SECRET_KEY);
}

type Pull = { ok: BankLine[]; account: string } | { error: string };

/** One pull of the linked account. It is the bank's list at this moment, not a hold. */
export async function pullAccount(id: string, knownAccount = ""): Promise<Pull> {
  const key = process.env.MONO_SECRET_KEY;
  if (!key) return { error: "The live bank is not connected on this server. Nothing was pulled." };
  if (!/^[A-Za-z0-9]{16,40}$/.test(id)) return { error: "This book is not linked to an account." };
  const account = knownAccount || (await accountNumber(id, key));
  if (!account) return { error: "The bank did not give a 10-digit account. Nothing was saved." };
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  let next: string | null = `${HOST}/v2/accounts/${id}/transactions?start=${start}&end=${end}&limit=200`;
  const rows: { amount: number; type: string; date: string; narration?: string; balance?: number | null }[] = [];
  for (let page = 0; page < 8 && next; page += 1) {
    if (!next.startsWith(`${HOST}/`)) return { error: "The bank pointed somewhere else. The pull was not saved." };
    const response = await ask(next, key);
    if (!response) return { error: "The bank did not answer. Nothing was saved." };
    const body = (await response.json().catch(() => null)) as { data?: unknown; paging?: { next?: string | null } } | null;
    if (!response.ok || !body) return { error: "The bank refused the pull. Nothing was saved." };
    const list = Array.isArray(body.data) ? body.data : [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const row = item as { amount?: unknown; type?: unknown; date?: unknown; narration?: unknown; balance?: unknown };
      if (typeof row.amount !== "number" || typeof row.type !== "string" || typeof row.date !== "string") {
        return { error: "A line from the bank was incomplete. The pull was not saved." };
      }
      rows.push({
        amount: row.amount,
        type: row.type,
        date: row.date,
        narration: typeof row.narration === "string" ? row.narration : "",
        balance: typeof row.balance === "number" ? row.balance : null,
      });
    }
    const more = typeof body.paging?.next === "string" ? body.paging.next : null;
    next = more && more !== next ? more : null;
    if (rows.length > 2000) return { error: "The bank returned more than 2,000 lines. Nothing was saved." };
  }
  const parsed = linesFromFeed(rows, account);
  if ("error" in parsed) return parsed;
  return { ok: parsed.ok, account };
}

export async function startLink(origin: string, name: string, email: string, ref: string): Promise<{ url: string; state: string } | { error: string }> {
  const key = process.env.MONO_SECRET_KEY;
  if (!key) return { error: "The live bank is not connected on this server." };
  const state = randomBytes(16).toString("base64url");
  const response = await ask(`${HOST}/v2/accounts/initiate`, key, {
    method: "POST",
    body: JSON.stringify({
      customer: { name: name.slice(0, 80), email: email.slice(0, 80) },
      scope: "auth",
      redirect_url: `${origin}/api/bank/back?state=${encodeURIComponent(state)}`,
      meta: { ref: ref.slice(0, 40) },
    }),
  });
  const body = (await response?.json().catch(() => null)) as { data?: { mono_url?: string } } | null;
  const url = body?.data?.mono_url;
  if (!response?.ok || !url || !url.startsWith("https://")) return { error: "The bank did not open a link. Nothing was connected." };
  return { url, state };
}

/** The bank return must carry the same ticket this browser was given. A borrowed code is refused. */
export function bankTicketOk(given: string, saved: string): boolean {
  if (given.length < 16 || given.length !== saved.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(saved));
}

export async function exchangeCode(code: string): Promise<{ id: string } | { error: string }> {
  const key = process.env.MONO_SECRET_KEY;
  if (!key) return { error: "The live bank is not connected on this server." };
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(code)) return { error: "The bank did not return a code." };
  const response = await ask(`${HOST}/v2/accounts/auth`, key, {
    method: "POST",
    body: JSON.stringify({ code }),
  });
  const body = (await response?.json().catch(() => null)) as { data?: { id?: string } } | null;
  const id = body?.data?.id ?? "";
  if (!response?.ok || !/^[A-Za-z0-9]{16,40}$/.test(id)) return { error: "The bank did not confirm the account. Nothing was linked." };
  return { id };
}

async function accountNumber(id: string, key: string): Promise<string> {
  const response = await ask(`${HOST}/v2/accounts/${id}`, key);
  const body = (await response?.json().catch(() => null)) as { data?: { account?: { account_number?: string } } } | null;
  const digits = body?.data?.account?.account_number?.replace(/\D/g, "") ?? "";
  return digits.length === 10 ? digits : "";
}

async function ask(url: string, key: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, {
      ...init,
      headers: { "content-type": "application/json", accept: "application/json", "mono-sec-key": key, ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    return null;
  }
}
