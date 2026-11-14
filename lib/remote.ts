import path from "node:path";
import type { Store } from "./store";

// Mavren on a host with no disk of its own (Vercel). The sealed records live in Supabase and the lock that
// keeps two requests from writing over each other lives there too, because two requests can land on two
// different servers. The rest of Mavren sees only get, put and exclusive. It does not know where they go.
// Supabase holds ciphertext only. It never has the record key.

export type RemoteConfig = { url: string; key: string; fetch?: typeof fetch };

function local(url: string): boolean {
  return url.startsWith("http://localhost") || url.startsWith("http://127.0.0.1");
}

/**
 * The Supabase address and server key from the environment, or null when none is set.
 * One of the two without the other is an error, so a half-set deploy stops and does not quietly use a local file.
 */
export function remoteConfig(): RemoteConfig | null {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url && !key) return null;
  if (!(url.startsWith("https://") || local(url)) || key.length < 20) {
    throw new Error("SUPABASE_URL must start with https:// and SUPABASE_SERVICE_ROLE_KEY must be set. Nothing was opened.");
  }
  return { url, key };
}

function call(config: RemoteConfig, route: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
  const send = config.fetch ?? fetch;
  return send(`${config.url}/rest/v1/${route}`, {
    ...init,
    cache: "no-store",
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...init.headers,
    },
  });
}

async function mustBeOk(response: Response, what: string): Promise<void> {
  if (response.ok) return;
  // The reason is not passed on. It can name a table or a key. The status is enough to find it in the Supabase log.
  throw new Error(`The record store refused ${what} (${response.status}). Nothing was changed.`);
}

export class SupabaseStore implements Store {
  private readonly config: RemoteConfig;

  constructor(config: RemoteConfig) {
    this.config = config;
  }

  async get(file: string): Promise<string | null> {
    const name = path.basename(file);
    const response = await call(this.config, `mavren_records?name=eq.${encodeURIComponent(name)}&select=body`, { method: "GET" });
    await mustBeOk(response, "a read");
    const rows = (await response.json()) as { body: string }[];
    // An empty answer means nothing was stored yet. A refused or broken answer threw above and never looks empty,
    // or the next save would overwrite records that are still there.
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return typeof rows[0].body === "string" ? rows[0].body : null;
  }

  async put(file: string, body: string): Promise<void> {
    const name = path.basename(file);
    const response = await call(this.config, "mavren_records?on_conflict=name", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ name, body, updated_at: new Date().toISOString() }),
    });
    await mustBeOk(response, "a save");
  }
}

export type Locker = <T>(key: string, job: () => Promise<T>) => Promise<T>;

type LockOptions = { ttlMs?: number; waitMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number };

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A lock shared by every server. A job with the same key waits until the one before it is done.
 * A lock that is never released (a server that died) lets go by itself after ttlMs.
 */
export function supabaseLocker(config: RemoteConfig, options: LockOptions = {}): Locker {
  const ttlMs = options.ttlMs ?? 20_000;
  const waitMs = options.waitMs ?? 12_000;
  const sleep = options.sleep ?? pause;
  const now = options.now ?? Date.now;

  return async <T>(key: string, job: () => Promise<T>): Promise<T> => {
    const owner = `${now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    const started = now();
    for (;;) {
      const stamp = new Date(now()).toISOString();
      // Clear a lock that ran out, then try to take the key. Only one request can insert it.
      await mustBeOk(
        await call(config, `mavren_locks?name=eq.${encodeURIComponent(key)}&until=lt.${encodeURIComponent(stamp)}`, { method: "DELETE" }),
        "a lock clean-up",
      );
      const taken = await call(config, "mavren_locks?on_conflict=name", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
        body: JSON.stringify({ name: key, owner, until: new Date(now() + ttlMs).toISOString() }),
      });
      await mustBeOk(taken, "a lock");
      const rows = (await taken.json()) as { owner: string }[];
      if (Array.isArray(rows) && rows.length === 1 && rows[0].owner === owner) break;
      if (now() - started > waitMs) throw new Error("Mavren is busy with another request. Try again in a moment.");
      await sleep(40 + Math.floor(Math.random() * 80));
    }
    try {
      return await job();
    } finally {
      // Only the owner lets go. If this fails the lock ends by itself after ttlMs.
      await call(config, `mavren_locks?name=eq.${encodeURIComponent(key)}&owner=eq.${encodeURIComponent(owner)}`, { method: "DELETE" }).catch(() => undefined);
    }
  };
}

let shared: Locker | null | undefined;

/** The lock for this deploy: shared when Supabase is set, none when Mavren keeps its files on one server. */
export function defaultLocker(): Locker | null {
  if (shared !== undefined) return shared;
  const config = remoteConfig();
  shared = config ? supabaseLocker(config) : null;
  return shared;
}
