// A small load check against the built app: signed-in reads at some concurrency. It reports latency and fails on any error or a very slow 95th percentile.
// This is a sanity check of one small instance, not a capacity test.
import { readFileSync } from "node:fs";
const base = process.env.SMOKE_URL ?? "http://localhost:3000";
const seeds = JSON.parse(readFileSync(process.env.SCREENS_SEED ?? "/tmp/screens-seed.json", "utf8"));
const paths = ["/api/core/morning", "/api/core/payables", "/api/core/purchasing", "/api/core/policy"];
const total = 400, concurrency = 20;
const times = []; let errors = 0, next = 0;
async function worker() {
  while (next < total) {
    const i = next++; const path = paths[i % paths.length];
    const t = performance.now();
    try {
      const r = await fetch(base + path, { headers: { cookie: `mavren-seat=${seeds.owner}` } });
      await r.text();
      if (r.status !== 200) errors++;
    } catch { errors++; }
    times.push(performance.now() - t);
  }
}
const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, worker));
const seconds = (performance.now() - started) / 1000;
times.sort((a, b) => a - b);
const q = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))]);
console.log(`load: ${total} signed-in reads, ${concurrency} at a time, ${seconds.toFixed(1)} s, ${(total / seconds).toFixed(0)} per second, p50 ${q(0.5)} ms, p95 ${q(0.95)} ms, max ${q(1)} ms, errors ${errors}`);
if (errors > 0) { console.error("load: some requests failed"); process.exit(1); }
if (q(0.95) > 5000) { console.error("load: 95th percentile above 5 seconds"); process.exit(1); }
