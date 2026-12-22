// Helper for 94_owner_first_device_cross_instance.sh. One file, four jobs chosen by argv[2]:
//   shim     a tiny HTTP front for the REAL db/mavren.sql functions (the routes Supabase's REST door gives them), so SupabaseStore runs unchanged.
//   prepare  claim the owner and stop at the "register first device" step (writes state.json).
//   worker   one separate application instance: tries to register its own device at a fixed moment.
//   verify   asks the shared store what the door now holds and checks it.
// Test only. Nothing here ships.
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [, , job, ...rest] = process.argv;
const ORIGIN = "https://door.example";
const RP = "door.example";
const CODE = "yard-gate-19";
const cookieOf = (c: string) => c.split(";")[0];
const asRequest = (...c: string[]) => new Request(`${ORIGIN}/api/enter/face`, { headers: { cookie: c.join("; ") } });
/** Every request the app serves runs inside serial(): store.critical(handler). The same here, so SupabaseStore.put has its change context. */
async function change<T>(job: () => Promise<T>): Promise<T> {
  const { store } = await import("../../lib/store");
  const shared = store();
  return shared.critical ? shared.critical(job) : job();
}
const out = (o: unknown) => console.log("RESULT " + JSON.stringify(o));

async function shim() {
  const pgmod = (await import("pg")) as unknown as { Pool?: new (o: unknown) => any; default?: { Pool: new (o: unknown) => any } };
  const Pool = (pgmod.Pool ?? pgmod.default!.Pool) as new (o: unknown) => { query: (q: string, a?: unknown[]) => Promise<{ rows: any[] }> };
  const pool = new Pool({ connectionString: process.env.SHIM_DB, max: 20 });
  const blind = process.env.SHIM_BLIND === "1"; // CONTROL: no version check, no lease
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = (status: number, value: unknown) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(typeof value === "string" ? value : JSON.stringify(value)); };
    try {
      if (req.method === "GET" && url.pathname === "/rest/v1/mavren_records") {
        const name = (url.searchParams.get("name") ?? "").replace(/^eq\./, "");
        const r = await pool.query("select body, version from public.mavren_records where name = $1", [name]);
        return send(200, r.rows.map((x) => ({ body: x.body, version: Number(x.version) })));
      }
      const m = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
      if (req.method === "POST" && m) {
        const a = JSON.parse(body || "{}");
        if (m[1] === "mavren_acquire") return send(200, blind ? true : (await pool.query("select public.mavren_acquire($1,$2) as v", [a.p_token, a.p_seconds])).rows[0].v);
        if (m[1] === "mavren_release") { await pool.query("select public.mavren_release($1)", [a.p_token]); return send(200, ""); }
        if (m[1] === "mavren_put") {
          if (blind) {
            const r = await pool.query("insert into public.mavren_records (name, body, version) values ($1,$2,1) on conflict (name) do update set body = excluded.body, version = mavren_records.version + 1 returning version", [a.p_name, a.p_body]);
            return send(200, String(r.rows[0].version));
          }
          const r = await pool.query("select public.mavren_put($1,$2,$3) as v", [a.p_name, a.p_body, a.p_expected]);
          return send(200, String(r.rows[0].v));
        }
      }
      send(404, { message: "no such route" });
    } catch (error) {
      send(400, { message: String((error as Error).message) });
    }
  });
  server.listen(Number(process.env.SHIM_PORT), "127.0.0.1", () => console.log("READY"));
}

async function prepare() {
  const d = await import("../../lib/door.server");
  const { totp } = await import("../../lib/totp");
  const claimed = await change(() => d.claimOwner(CODE, ""));
  if ("error" in claimed || !claimed.secret || !claimed.backups) throw new Error("claim: " + JSON.stringify(claimed));
  const token = decodeURIComponent(cookieOf(claimed.cookie).slice("mavren-wait=".length));
  const done = await change(() => d.finishSignIn(token, totp(String(claimed.secret))));
  if ("error" in done || !("step" in done) || done.step !== "face-setup") throw new Error("finish: " + JSON.stringify(done));
  writeFileSync(rest[0], JSON.stringify({ wait: cookieOf(done.cookies[0]), spare: claimed.backups, secret: claimed.secret }));
  out({ ok: true });
}

async function worker() {
  const [stateFile, who, proofIndex, goAt, keyFile, mode] = rest;
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const { SoftKey } = await import("../../lib/softkey.testkit");
  const d = await import("../../lib/door.server");
  const { store, useStore, SupabaseStore } = await import("../../lib/store");
  if (mode === "nolease") useStore(new SupabaseStore(process.env.MAVREN_DB_URL!, process.env.MAVREN_DB_KEY!, fetch, 0, 10_000));
  const key = new SoftKey();
  writeFileSync(keyFile, JSON.stringify(key.toJSON()));
  const options = await change(() => d.faceOptions(asRequest(state.wait)));
  if ("error" in options) { out({ who, ok: false, error: options.error, stage: "options" }); return; }
  const challenge = (options.options as { challenge: string }).challenge;
  const request = asRequest(cookieOf(options.cookie));
  const answer = key.register(challenge, ORIGIN, RP, true);
  const proof = state.spare[Number(proofIndex)];
  while (Date.now() < Number(goAt)) await new Promise((r) => setTimeout(r, 1));
  // The route runs its handler inside serial(): store.critical(handler). The same here, in this instance's own process.
  const shared = store();
  try {
    const result = await (shared.critical ? shared.critical(() => d.faceCheck(request, answer as never, true, false, proof)) : d.faceCheck(request, answer as never, true, false, proof));
    out({ who, ok: !("error" in result), error: "error" in result ? result.error : undefined, credentialId: key.id });
  } catch (error) {
    // Without the lease the database may refuse a write of ANY record this request touches (the challenge list, the keys). The route answers that as an
    // error ("try again"); it is a refusal, never a registration.
    if ((error as Error).message.includes("The record changed while this was being saved")) out({ who, ok: false, error: "refused by the database: record changed", conflict: true, credentialId: key.id });
    else throw error;
  }
}

async function verify() {
  const [stateFile, winnerKeyFile, winnerProof, loserProof, wantKeys] = rest;
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const { SoftKey } = await import("../../lib/softkey.testkit");
  const { totp } = await import("../../lib/totp");
  const d = await import("../../lib/door.server");
  const problems: string[] = [];
  // 1. The door holds exactly the registered number of owner devices, and it is the winner's.
  const begun = await change(() => d.beginSignIn("owner", CODE, "elsewhere"));
  if ("error" in begun || begun.step !== "factor") throw new Error("begin: " + JSON.stringify(begun));
  const wait = decodeURIComponent(cookieOf(begun.cookie).slice("mavren-wait=".length));
  const done = await change(() => d.finishSignIn(wait, totp(state.secret, Date.now() + 30_000))).catch((e) => ({ error: String(e) }));
  if ("error" in done || !("step" in done)) throw new Error("finish: " + JSON.stringify(done));
  const options = await change(() => d.faceOptions(asRequest(cookieOf(done.cookies[0]))));
  if ("error" in options) throw new Error("options: " + options.error);
  const allowed = ((options.options as { allowCredentials?: { id: string }[] }).allowCredentials ?? []).map((c) => c.id);
  const winner = winnerKeyFile ? new SoftKey(JSON.parse(readFileSync(winnerKeyFile, "utf8"))) : null;
  if (allowed.length !== Number(wantKeys)) problems.push(`the door holds ${allowed.length} owner devices, expected ${wantKeys}`);
  if (winner && !allowed.includes(winner.id)) problems.push("the winner's device is not the one on the door");
  // 2. The winner's device really opens the door.
  if (winner) {
    const challenge = (options.options as { challenge: string }).challenge;
    const res = await change(() => d.faceCheck(asRequest(cookieOf(options.cookie)), winner.assert(challenge, ORIGIN, RP, true) as never, false));
    if ("error" in res) problems.push("the winner's device did not open the door: " + res.error);
  }
  // 3. Spare codes: the winner's was used up; a loser's was not (recovery with the winner's device uses one and says so if it is gone).
  if (winner && winnerProof !== "-") {
    const recoverWith = async (code: string) => {
      const ro = await change(() => d.recoverOptions(asRequest()));
      if ("error" in ro) return { error: ro.error };
      const challenge = (ro.options as { challenge: string }).challenge;
      return change(() => d.recoverSeat(asRequest(cookieOf(ro.cookie)), winner.assert(challenge, ORIGIN, RP, true) as never, code, "marsh-lantern-73"));
    };
    const used = await recoverWith(state.spare[Number(winnerProof)]);
    if (!("error" in used) || !/already used/.test(used.error)) problems.push("the winner's spare code was not used up: " + JSON.stringify(used).slice(0, 120));
    if (loserProof !== "-") {
      const fresh = await recoverWith(state.spare[Number(loserProof)]);
      if ("error" in fresh) problems.push("a losing request's spare code was used up: " + fresh.error);
    }
  }
  out({ ok: problems.length === 0, problems, allowed: allowed.length });
}

const jobs: Record<string, () => Promise<void>> = { shim, prepare, worker, verify };
if (!jobs[job]) throw new Error("unknown job " + job);
void path;
jobs[job]().catch((error) => { console.log("RESULT " + JSON.stringify({ ok: false, crashed: String(error?.stack ?? error).slice(0, 400) })); process.exit(0); });
