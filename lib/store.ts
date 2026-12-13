import { AsyncLocalStorage } from "node:async_hooks";
import { enterShelf } from "./shelf.server";
import { floodGuard } from "./flood";
import { sharedGuard } from "./ratelimit";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

// Where the sealed records are kept. Everything stored here is already encrypted by the caller,
// so a store only ever holds ciphertext. A database store can replace the file store without
// touching the rules, because the rest of Mavren sees only get and put.
export interface Store {
  /** The stored text, or null when nothing has been stored under that name yet. Any other failure throws. */
  get(name: string): Promise<string | null>;
  /** Replaces the whole value in one step. A crash leaves the old value or the new one, never half of each. */
  put(name: string, body: string): Promise<void>;
  /**
   * Runs one whole change (read, decide, save) with no other change running anywhere at the same time.
   * Only a store shared by several servers needs this. The file store lives on one server, where
   * exclusive() already puts changes in a line, so it leaves this out.
   */
  critical?<T>(job: () => Promise<T>): Promise<T>;
  /** Counts one request under a hashed key in a fixed window and returns the count so far. Shared by every server. Needs no lease. Optional. */
  hit?(key: string, windowSeconds: number): Promise<number>;
}

export class FileStore implements Store {
  async get(file: string): Promise<string | null> {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      // A missing file means nothing was stored yet. A file that cannot be read must never look empty,
      // or the next save would overwrite records that are still there.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async put(file: string, body: string): Promise<void> {
    await mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      const handle = await open(temp, "w", 0o600);
      try {
        await handle.writeFile(body, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}

/** Two changes tried to replace the same record. The second one is refused, never merged. */
export class ConflictError extends Error {
  constructor() {
    super("The record changed while this was being saved. Nothing was replaced. Try again.");
  }
}

type Held = { seen: Map<string, number | null> };
const held = new AsyncLocalStorage<Held>();

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Keeps the sealed records in a Postgres table through Supabase's REST door, with the server key only.
 * The table holds ciphertext. Two guards keep servers from overwriting each other:
 *  1. critical() takes one lease for the whole database, so changes run one at a time across every server.
 *  2. Each save names the version it read. If the record moved on, the save is refused and nothing is replaced.
 * A failed read throws. It never looks like an empty record.
 */
export class SupabaseStore implements Store {
  constructor(
    private readonly url: string,
    private readonly key: string,
    private readonly request: typeof fetch = fetch,
    private readonly leaseSeconds = 30,
    private readonly patienceMs = 10_000,
  ) {}

  private async send(route: string, init: RequestInit = {}): Promise<unknown> {
    const response = await this.request(`${this.url.replace(/\/$/, "")}/rest/v1/${route}`, {
      ...init,
      headers: { apikey: this.key, authorization: `Bearer ${this.key}`, "content-type": "application/json", ...(init.headers ?? {}) },
      cache: "no-store",
    });
    const text = await response.text();
    if (!response.ok) {
      if (text.includes("mavren_conflict")) throw new ConflictError();
      throw new Error(`The database did not answer (${response.status}). Nothing was replaced.`);
    }
    return text.length === 0 ? null : JSON.parse(text);
  }

  async get(file: string): Promise<string | null> {
    const name = path.basename(file);
    const rows = (await this.send(`mavren_records?name=eq.${encodeURIComponent(name)}&select=body,version`)) as { body: string; version: number }[];
    const seen = held.getStore()?.seen;
    if (!Array.isArray(rows)) throw new Error("The database gave an answer Mavren does not understand. Nothing was replaced.");
    if (rows.length === 0) {
      seen?.set(name, null);
      return null;
    }
    seen?.set(name, Number(rows[0].version));
    return rows[0].body;
  }

  async put(file: string, body: string): Promise<void> {
    const name = path.basename(file);
    const context = held.getStore();
    if (!context) throw new Error("A record can only be saved inside one change at a time.");
    let expected = context.seen.get(name);
    if (expected === undefined) {
      // Saved without being read first in this change: take the current version now. The lease already keeps others out.
      await this.get(file);
      expected = context.seen.get(name) ?? null;
    }
    const version = await this.send("rpc/mavren_put", {
      method: "POST",
      body: JSON.stringify({ p_name: name, p_body: body, p_expected: expected }),
    });
    context.seen.set(name, Number(version));
  }

  async hit(key: string, windowSeconds: number): Promise<number> {
    const counted = await this.send("rpc/mavren_rate_hit", { method: "POST", body: JSON.stringify({ p_key: key, p_window_seconds: windowSeconds }) });
    if (typeof counted !== "number") throw new Error("The shared request count gave an answer Mavren does not understand.");
    return counted;
  }

  async critical<T>(job: () => Promise<T>): Promise<T> {
    // A change inside a change (one request calling another step) already holds the lease.
    if (held.getStore()) return job();
    const token = randomUUID();
    const began = Date.now();
    const until = began + this.patienceMs;
    for (;;) {
      const got = await this.send("rpc/mavren_acquire", { method: "POST", body: JSON.stringify({ p_token: token, p_seconds: this.leaseSeconds }) });
      if (got === true) break;
      if (Date.now() > until) throw new Error("Mavren is busy with another change. Try again in a moment.");
      await wait(40 + Math.floor(Math.random() * 80));
    }
    const got = Date.now();
    try {
      return await held.run({ seen: new Map() }, job);
    } finally {
      await this.send("rpc/mavren_release", { method: "POST", body: JSON.stringify({ p_token: token }) }).catch(() => undefined);
      // Timing only, no record names or contents. This is how the real cost of the one shared lease is measured.
      console.info(JSON.stringify({ event: "mavren_lease", waitMs: got - began, holdMs: Date.now() - got }));
    }
  }
}

function chosen(): Store {
  if (process.env.MAVREN_STORE !== "supabase") {
    // On a live server a quiet fall back to local files would lose data on the next deploy. It must be asked for by name.
    if (process.env.NODE_ENV === "production" && process.env.MAVREN_STORE !== "file" && process.env.NEXT_PHASE !== "phase-production-build") {
      throw new Error("MAVREN_STORE is not set. On a live server set it to supabase (shared) or file (one server only). Nothing was opened.");
    }
    return new FileStore();
  }
  const url = process.env.MAVREN_DB_URL;
  const key = process.env.MAVREN_DB_KEY;
  if (!url || !key) throw new Error("MAVREN_STORE is supabase but MAVREN_DB_URL or MAVREN_DB_KEY is missing. Nothing was opened.");
  return new SupabaseStore(url, key);
}

let current: Store | null = null;

export function store(): Store {
  current ??= chosen();
  return current;
}

/** Runs one request as one change, for a store shared by several servers. A one-server store needs nothing here. */
export function serial<A extends unknown[], R>(handler: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A) => {
    // Refuse a flood before taking the shared lease, so a stranger cannot make everyone else wait.
    const first = args[0];
    if (first instanceof Request) {
      const refused = floodGuard(first);
      if (refused) return refused as unknown as R;
      // Sign-in writes are also counted in the shared database, so the limit holds across server instances.
      const shared = store();
      const sharedRefusal = await sharedGuard(first, shared.hit?.bind(shared));
      if (sharedRefusal) return sharedRefusal as unknown as R;
    }
    return enterShelf(() => {
    const shared = store();
    return shared.critical ? shared.critical(() => handler(...args)) : handler(...args);
    });
  };
}

/** For tests, and for the day a database store is switched on. */
export function useStore(next: Store): void {
  current = next;
}
