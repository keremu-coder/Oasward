import { defaultLocker } from "./remote";

// Runs jobs with the same key one after another, so two requests cannot read the same old
// record and each write over the other. On one server the chain below does it. When the records
// live in Supabase, the shared lock does it too, because two requests can reach two servers.
const chains = new Map<string, Promise<void>>();

export async function exclusive<T>(key: string, job: () => Promise<T>): Promise<T> {
  const before = chains.get(key) ?? Promise.resolve();
  const shared = defaultLocker();
  const guarded = () => (shared ? shared(key, job) : job());
  const run = before.then(guarded, guarded);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, tail);
  try {
    return await run;
  } finally {
    if (chains.get(key) === tail) chains.delete(key);
  }
}
