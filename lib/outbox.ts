// Facts that happen at the yard, where the signal is bad: a gate entry, a count, a delivery, a fuel reading. These are written down on the phone
// and sent when the signal is back. Decisions are never in this list: an approval, a payment, a release or a new person has to reach the server.
// The server still applies every rule when the change arrives, so a change it refuses is shown to the person, not hidden.

export const FIELD_FACTS: Record<string, { actions: string[]; label: string }> = {
  "/api/core/trips": { actions: ["load", "start", "deliver"], label: "Trip" },
  "/api/core/orders": { actions: ["gate", "count", "receive"], label: "Delivery" },
  "/api/core/fuel": { actions: ["confirm"], label: "Fuel reading" },
  "/api/core/stock": { actions: ["receive", "count"], label: "Stock" },
  "/api/core/hires": { actions: ["log"], label: "Days worked" },
  "/api/core/certificates": { actions: ["record"], label: "Certificate" },
  "/api/core/assets": { actions: ["verify"], label: "Asset check" },
  "/api/core/crews": { actions: ["submit"], label: "Attendance sheet" },
};

export const OUTBOX = "oas-outbox";
export const REFUSED = "oas-outbox-refused";
export const WHO = "oas-who";
const LIMIT = 50;

export type Queued = { id: string; url: string; body: string; who: string; company: string; at: string; label: string };
export type Refused = { id: string; at: string; label: string; reason: string };
export type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

export function actionOf(body: string | null | undefined): string {
  try {
    const parsed = JSON.parse(body ?? "") as { action?: unknown };
    return typeof parsed.action === "string" ? parsed.action : "";
  } catch {
    return "";
  }
}

/** Only a recorded fact, on a known screen, may wait on the phone. */
export function queueable(path: string, method: string, body: string | null | undefined): boolean {
  if (method.toUpperCase() !== "POST") return false;
  const rule = FIELD_FACTS[path];
  return Boolean(rule && rule.actions.includes(actionOf(body)));
}

function read<T>(store: Store, key: string): T[] {
  try {
    const parsed = JSON.parse(store.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export const waiting = (store: Store): Queued[] => read<Queued>(store, OUTBOX);
export const refusedList = (store: Store): Refused[] => read<Refused>(store, REFUSED);

export function whoIs(store: Store): { id: string; company: string } | null {
  try {
    const parsed = JSON.parse(store.getItem(WHO) ?? "null") as { id?: unknown; company?: unknown } | null;
    return parsed && typeof parsed.id === "string" ? { id: parsed.id, company: typeof parsed.company === "string" ? parsed.company : "" } : null;
  } catch {
    return null;
  }
}

/** Keeps the change on the phone with the person it belongs to. Returns false when it cannot be kept, so the screen shows its normal error. */
export function keep(store: Store, path: string, body: string, now = new Date()): boolean {
  const who = whoIs(store);
  if (!who) return false;
  const list = waiting(store);
  if (list.length >= LIMIT) return false;
  const rule = FIELD_FACTS[path];
  list.push({ id: `${now.getTime()}-${list.length}`, url: path, body, who: who.id, company: who.company, at: now.toISOString(), label: `${rule?.label ?? "Change"} (${actionOf(body)})` });
  try {
    store.setItem(OUTBOX, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends what is waiting, oldest first, and only for the person who is signed in now. A change made by someone else stays until that person signs in.
 * Stops at the first one that cannot reach the server. A change the server refuses is removed and put in the refused list with its reason.
 */
export async function flush(store: Store, send: (url: string, body: string) => Promise<{ ok: boolean; status: number; error?: string }>, current: { id: string; company: string } | null): Promise<{ sent: number; refused: number; left: number }> {
  let sent = 0;
  let refused = 0;
  if (!current) return { sent, refused, left: waiting(store).length };
  let list = waiting(store);
  for (const item of [...list]) {
    if (item.who !== current.id || item.company !== current.company) continue;
    let result: { ok: boolean; status: number; error?: string };
    try {
      result = await send(item.url, item.body);
    } catch {
      break;
    }
    if (result.status >= 500 || result.status === 429 || result.status === 401) break;
    list = list.filter((row) => row.id !== item.id);
    store.setItem(OUTBOX, JSON.stringify(list));
    if (result.ok) sent++;
    else {
      refused++;
      const notes = refusedList(store);
      notes.push({ id: item.id, at: new Date().toISOString(), label: item.label, reason: result.error ?? "The server did not accept it." });
      store.setItem(REFUSED, JSON.stringify(notes.slice(-20)));
    }
  }
  return { sent, refused, left: waiting(store).length };
}
