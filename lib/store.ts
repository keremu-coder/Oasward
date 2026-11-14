import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { remoteConfig, SupabaseStore } from "./remote";

// Where the sealed records are kept. Everything stored here is already encrypted by the caller,
// so a store only ever holds ciphertext. A database store can replace the file store without
// touching the rules, because the rest of Mavren sees only get and put.
export interface Store {
  /** The stored text, or null when nothing has been stored under that name yet. Any other failure throws. */
  get(name: string): Promise<string | null>;
  /** Replaces the whole value in one step. A crash leaves the old value or the new one, never half of each. */
  put(name: string, body: string): Promise<void>;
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

let current: Store | null = null;

export function store(): Store {
  if (current) return current;
  const remote = remoteConfig();
  if (remote) {
    current = new SupabaseStore(remote);
  } else if (process.env.VERCEL) {
    // A Vercel server has no disk that lasts. A file store there would lose every record at the next deploy.
    throw new Error("This deploy has no record store. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Nothing was opened.");
  } else {
    current = new FileStore();
  }
  return current;
}

/** For tests, and for the day a database store is switched on. */
export function useStore(next: Store): void {
  current = next;
}
