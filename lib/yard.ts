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
    bank?: string;
    accountName?: string;
    accountNumber?: string;
    tin?: string;
    cac?: string;
    directors?: string;
    po?: string;
    poAmount?: number;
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
