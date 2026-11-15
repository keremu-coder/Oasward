import type { Ledger, Payment, Vendor } from "./ledger";

export type YardPerson = { id: string; name: string; role?: string };
export type YardCompany = {
  name?: string;
  seats?: Record<string, string>;
  vendors?: Vendor[];
  payments?: Payment[];
  ownBills?: number;
};

export type CompanyDraft = {
  name?: string;
  seats?: Record<string, string>;
  bill?: {
    vendorName: string;
    amount: number;
    purpose: string;
    requestedBy: string;
    invoice: string;
    site: string;
    needsField: boolean;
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

export async function loadYard(): Promise<YardCache | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction("kv", "readonly").objectStore("kv").get(KEY);
      req.onsuccess = () => resolve((req.result as YardCache) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveYard(value: YardCache): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearYard(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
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
