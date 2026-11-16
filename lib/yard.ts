import { isSealed, newSalt, openWith, sealWith, deriveKey, validPin, waitAfter } from "./devicelock";
import type { Ledger, Payment, Vendor } from "./ledger";

export type YardPerson = { id: string; name: string; role?: string };
export type YardCompany = {
  name?: string;
  seats?: Record<string, string>;
  vendors?: Vendor[];
  payments?: Payment[];
  ownBills?: number;
  live?: boolean;
};

export type CompanyDraft = {
  name?: string;
  seats?: Record<string, string>;
  live?: boolean;
  bill?: {
    vendorName: string;
    amount: number;
    purpose: string;
    requestedBy: string;
    invoice: string;
    site: string;
    needsField: boolean;
    qty?: number;
    directors?: string;
    tin?: string;
    incorporated?: string;
    accountName?: string;
    accountNumber?: string;
    currency?: string;
  };
};

export type YardCache = {
  ledger: Ledger;
  person: YardPerson;
  people: { id: string; name: string; hasCode?: boolean; role?: string }[];
  company: YardCompany | null;
  outbox: Ledger[];
  pendingCompany?: CompanyDraft[];
};

const DB = "mavren-yard";
const KEY = "book";
const LOCK = "lock";

// The key lives only in memory. Closing the page, or leaving, forgets it.
let unlocked: { key: CryptoKey; salt: string } | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvGet(name: string): Promise<unknown> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction("kv", "readonly").objectStore("kv").get(name);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function kvSet(name: string, value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, name);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function kvDelete(name: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").delete(name);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * none: nothing is kept on this device.
 * locked: a copy is kept and sealed. It opens only with the device PIN.
 * legacy: a copy from an older version is kept in the clear. It is sealed as soon as a PIN is set.
 */
export type DeviceState = "none" | "locked" | "legacy";

export async function deviceState(): Promise<DeviceState> {
  if (typeof indexedDB === "undefined") return "none";
  try {
    const raw = await kvGet(KEY);
    if (raw == null) return "none";
    return isSealed(raw) ? "locked" : "legacy";
  } catch {
    return "none";
  }
}

export function isUnlocked(): boolean {
  return unlocked !== null;
}

export async function loadYard(): Promise<YardCache | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const raw = await kvGet(KEY);
    if (raw == null) return null;
    if (isSealed(raw)) return unlocked ? await openWith<YardCache>(unlocked.key, raw) : null;
    return raw as YardCache;
  } catch {
    return null;
  }
}

/** Keeps the copy, sealed. Returns false, and writes nothing, when the device has no PIN yet. A copy is never written in the clear. */
export async function saveYard(value: YardCache): Promise<boolean> {
  if (!unlocked) return false;
  await kvSet(KEY, await sealWith(unlocked.key, unlocked.salt, value));
  return true;
}

/** Chooses the PIN for this device and seals whatever older copy is here. */
export async function setPin(pin: string): Promise<void> {
  if (!validPin(pin)) throw new Error("The PIN must be six to twelve digits.");
  if ((await deviceState()) === "locked" && !unlocked) throw new Error("This device already has a PIN. Enter it, or clear the copy on this device.");
  const older = await loadYard();
  const salt = newSalt();
  unlocked = { key: await deriveKey(pin, salt), salt };
  await kvDelete(LOCK).catch(() => undefined);
  if (older) await saveYard(older);
}

type Misses = { misses: number; until: number };

export async function unlock(pin: string): Promise<{ ok: true } | { ok: false; waitSeconds: number }> {
  const raw = await kvGet(KEY);
  if (!isSealed(raw)) return { ok: false, waitSeconds: 0 };
  const lock = ((await kvGet(LOCK)) as Misses | null) ?? { misses: 0, until: 0 };
  const now = Date.now();
  if (lock.until > now) return { ok: false, waitSeconds: Math.ceil((lock.until - now) / 1000) };
  const key = await deriveKey(pin, raw.salt);
  if ((await openWith<YardCache>(key, raw)) === null) {
    const misses = lock.misses + 1;
    const wait = waitAfter(misses);
    await kvSet(LOCK, { misses, until: wait ? now + wait * 1000 : 0 } satisfies Misses);
    return { ok: false, waitSeconds: wait };
  }
  await kvDelete(LOCK).catch(() => undefined);
  unlocked = { key, salt: raw.salt };
  return { ok: true };
}

/** Forgets the key. The sealed copy stays. */
export function lockYard(): void {
  unlocked = null;
}

export async function hasUnsent(): Promise<boolean> {
  const kept = await loadYard();
  return Boolean(kept && (kept.outbox.length > 0 || (kept.pendingCompany?.length ?? 0) > 0));
}

export async function clearYard(): Promise<void> {
  unlocked = null;
  try {
    await kvDelete(KEY);
    await kvDelete(LOCK);
  } catch {
    /* a private window can refuse storage */
  }
}

export type SendResult = { ok: true } | { ok: false; status: number; error?: string };

export type SyncOutcome<T> = {
  /** Changes that still have to be sent. They are kept on the device. */
  left: T[];
  /** Changes the server refused. They are dropped, and the person must be told. */
  refused: number;
  /** The server's reason for the refusal, in its own words. */
  reason: string | null;
  /** The seat is no longer signed in. Nothing was lost; the changes stay on the device. */
  signedOut: boolean;
  sent: number;
};

/**
 * Sends the changes made without signal, one after another, and says exactly what happened to each.
 * A change is dropped only when the server answered and refused it. A dropped signal, a busy server
 * or an expired sign-in keeps every change that has not been sent.
 */
export async function syncOutbox<T>(outbox: T[], send: (item: T) => Promise<SendResult>): Promise<SyncOutcome<T>> {
  let sent = 0;
  for (let i = 0; i < outbox.length; i++) {
    let result: SendResult;
    try {
      result = await send(outbox[i]);
    } catch {
      return { left: outbox.slice(i), refused: 0, reason: null, signedOut: false, sent };
    }
    if (result.ok) {
      sent += 1;
      continue;
    }
    if (result.status === 401) return { left: outbox.slice(i), refused: 0, reason: null, signedOut: true, sent };
    if (result.status === 400 || result.status === 403 || result.status === 409 || result.status === 422) {
      // Each later change contains this one, so it cannot be applied either.
      return { left: [], refused: outbox.length - i, reason: result.error ?? "The record refused it.", signedOut: false, sent };
    }
    return { left: outbox.slice(i), refused: 0, reason: null, signedOut: false, sent };
  }
  return { left: [], refused: 0, reason: null, signedOut: false, sent };
}
