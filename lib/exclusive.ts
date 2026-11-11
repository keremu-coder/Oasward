// Runs jobs with the same key one after another, so two requests cannot read the same old
// record and each write over the other. This protects one running server. When Mavren moves to a
// database, the database transaction takes over this job.
const chains = new Map<string, Promise<void>>();

export async function exclusive<T>(key: string, job: () => Promise<T>): Promise<T> {
  const before = chains.get(key) ?? Promise.resolve();
  const run = before.then(job, job);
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
