// Model of the one shared lease in lib/store.ts (SupabaseStore.critical). It is a SIMULATION, not a measurement:
// it replays the same retry rule (40 to 120 ms wait between tries, 10 s patience) against a lease held for a chosen time.
// Use real hold times from the "mavren_lease" log line (holdMs) as the input. Run: node scripts/lease-bench.mjs 400
const hold = Number(process.argv[2] ?? 400);
const patience = 10_000;
const seconds = 60;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(writers, perSecondEach) {
  const scale = 20; // time runs 20x faster than real time so the model finishes quickly
  let locked = false, done = 0, refused = 0;
  const jobs = [];
  const total = Math.round(writers * perSecondEach * seconds);
  for (let i = 0; i < total; i += 1) {
    const at = (i / total) * seconds * 1000;
    jobs.push((async () => {
      await wait(at / scale);
      const until = Date.now() + patience / scale;
      for (;;) {
        if (!locked) { locked = true; break; }
        if (Date.now() > until) { refused += 1; return; }
        await wait((40 + Math.random() * 80) / scale);
      }
      await wait(hold / scale);
      locked = false;
      done += 1;
    })());
  }
  await Promise.all(jobs);
  return { writers, offeredPerSecond: +(writers * perSecondEach).toFixed(1), done, refused, refusedPercent: +((100 * refused) / total).toFixed(1) };
}

console.log(`SIMULATION. Lease hold per change: ${hold} ms. Ceiling if never idle: ${(1000 / hold).toFixed(1)} changes per second for ALL companies together.`);
for (const writers of [1, 3, 5, 10, 20]) console.log(JSON.stringify(await run(writers, 0.5)));
