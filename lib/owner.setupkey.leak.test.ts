// The setup key (MAVREN_SETUP_TOKEN) is a server secret. It may be typed into the first-device screen and compared on the server; it must never come
// back out: not in an API answer (success or refusal), not in an error, not in a log line, not in the audit trail, not in browser code.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SoftKey } from "./softkey.testkit";
import { totp } from "./totp";

const repo = process.cwd();
process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-leak-")));
process.env.MAVREN_SESSION_SECRET = "h".repeat(40);
process.env.MAVREN_ORIGIN = "https://door.example";
const TOKEN = "LEAKCHECK-setup-key-7f3a9c1d2e4b6a80";
process.env.MAVREN_SETUP_TOKEN = TOKEN;
delete process.env.MAVREN_STORE;
delete process.env.MAVREN_DEVICE_CHECK;
const ORIGIN = "https://door.example";
const RP = "door.example";

const seen: string[] = [];
const keep = (...args: unknown[]) => { seen.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")); };
for (const level of ["log", "info", "warn", "error", "debug"] as const) (console as unknown as Record<string, unknown>)[level] = keep;
const realStdout = process.stdout.write.bind(process.stdout);
const realStderr = process.stderr.write.bind(process.stderr);
process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => { if (typeof chunk === "string" && chunk.includes("LEAKCHECK")) seen.push(chunk); return (realStdout as (...a: unknown[]) => boolean)(chunk, ...rest); }) as typeof process.stdout.write;
process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => { if (typeof chunk === "string" && chunk.includes("LEAKCHECK")) seen.push(chunk); return (realStderr as (...a: unknown[]) => boolean)(chunk, ...rest); }) as typeof process.stderr.write;

const cookieOf = (c: string) => c.split(";")[0];
const answers: string[] = [];

test("the setup key never appears in answers, errors, logs, the audit trail or stored files, whether it is wrong, nearly right or right", async () => {
  const d = await import("./door.server");
  const { POST } = await import("../app/api/enter/face/route");
  const claimed = await d.claimOwner("yard-gate-19", TOKEN);
  assert.ok(!("error" in claimed) && claimed.secret);
  if ("error" in claimed || !claimed.secret) return;
  answers.push(JSON.stringify(claimed.cookie ?? ""));
  const realNow = Date.now.bind(Date);
  Date.now = () => realNow() + 120_000;
  const wait = decodeURIComponent(cookieOf(claimed.cookie).slice("mavren-wait=".length));
  const done = await d.finishSignIn(wait, totp(claimed.secret));
  assert.ok(!("error" in done) && "step" in done);
  if ("error" in done || !("step" in done)) return;
  const pass = cookieOf(done.cookies[0]);
  const device = new SoftKey();
  const call = async (proof: string) => {
    const options = await d.faceOptions(new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: pass } }));
    if ("error" in options) throw new Error(options.error);
    answers.push(JSON.stringify(options.options));
    const challenge = (options.options as { challenge: string }).challenge;
    const response = await POST(new Request(`${ORIGIN}/api/enter/face`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, cookie: cookieOf(options.cookie), "x-forwarded-for": "203.0.113.9" },
      body: JSON.stringify({ response: device.register(challenge, ORIGIN, RP, true), home: true, proof }),
    }));
    const text = await response.text();
    answers.push(text, JSON.stringify([...response.headers.entries()]));
    return { status: response.status, text };
  };
  for (const proof of ["", TOKEN.slice(0, -1) + "1", TOKEN.toLowerCase(), "x".repeat(5000)]) {
    const r = await call(proof);
    assert.notEqual(r.status, 200, `only the exact key may register (proof length ${proof.length}, ${r.text})`);
  }
  const ok = await call(TOKEN);
  assert.equal(ok.status, 200, `the right setup key registers the first device: ${ok.text}`);
  // After registration, a stale pass with the right key is refused with the "already registered" text.
  const late = await call(TOKEN);
  assert.equal(late.status, 401);
  Date.now = realNow;

  const everything = [...answers, ...seen].join("\n");
  assert.ok(!everything.includes(TOKEN), "the setup key appeared in an answer, an error or a log line");
  assert.ok(!everything.includes(TOKEN.slice(0, 20)), "a long piece of the setup key appeared");

  // Stored files: sealed, and the audit trail text, must not carry it either.
  const files: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) { const full = path.join(dir, name); if (statSync(full).isDirectory()) walk(full); else files.push(full); } };
  walk(process.cwd());
  for (const file of files) assert.ok(!readFileSync(file).includes(TOKEN), `the setup key is in a stored file: ${file}`);
});

test("browser code never reads or imports the setup key", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name) && !/\.testkit\.ts$/.test(name)) files.push(full);
    }
  };
  walk(path.join(repo, "app"));
  walk(path.join(repo, "lib"));
  const mentions = files.filter((f) => readFileSync(f, "utf8").includes("MAVREN_SETUP_TOKEN")).map((f) => path.relative(repo, f)).sort();
  assert.deepEqual(mentions, ["lib/door.server.ts", "lib/secret.ts"], "the setup key is read in exactly these two server files");
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!/^\s*["']use client["']/m.test(text.slice(0, 200))) continue;
    assert.ok(!/door\.server|lib\/secret|MAVREN_SETUP_TOKEN|process\.env\.(?!NEXT_PUBLIC_)/.test(text.replace(/\/\/.*$/gm, "")), `browser file ${path.relative(repo, file)} reaches server-only code or secrets`);
  }
  assert.ok(!files.some((f) => /NEXT_PUBLIC_.*SETUP/.test(readFileSync(f, "utf8"))), "no public variable carries the setup key");
});
