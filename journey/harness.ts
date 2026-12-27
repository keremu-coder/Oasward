// Shared pieces for the signed-in journey tests. Everything here is real: the route handlers, the signed cookies, the database. Only the malware scanner is a local stand-in service.
import { createServer, type Server } from "node:http";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
export const ORIGIN = "https://journey.test";

export type Who = "owner" | "amaka" | "chinedu" | "tunde" | "ibrahim" | "fatima" | "second" | "site2";
export type Reply = { status: number; body: Record<string, any> };

/** A stand-in for a scan service: says "infected" for the EICAR test string and "clean" for anything else. It is not a real engine. */
export function startScanner(): Promise<{ server: Server; url: string; seen: () => number }> {
  let seen = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen += 1;
      if (req.headers.authorization !== "Bearer journey-scan-key") { res.statusCode = 401; res.end(); return; }
      const infected = Buffer.concat(chunks).toString("latin1").includes(EICAR);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(infected ? { status: "infected", signature: "Eicar-Test-Signature", engine: "journey-stand-in", version: "1" } : { status: "clean", engine: "journey-stand-in", version: "1" }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    server.unref();
    const port = (server.address() as { port: number }).port;
    resolve({ server, url: `http://127.0.0.1:${port}`, seen: () => seen });
  }));
}

export async function boot() {
  const dir = process.env.JOURNEY_DIR;
  if (!dir) throw new Error("Run this through db/journey.sh.");
  mkdirSync(join(dir, "data"), { recursive: true });
  process.chdir(dir);
  const scanner = await startScanner();
  process.env.OASWARD_SCAN_URL = scanner.url;
  process.env.OASWARD_SCAN_KEY = "journey-scan-key";
  const door = await import("../lib/door.server");
  const routes = {
    purchasing: await import("../app/api/core/purchasing/route"),
    suppliers: await import("../app/api/core/suppliers/route"),
    evidence: await import("../app/api/core/evidence/route"),
    orders: await import("../app/api/core/orders/route"),
    payables: await import("../app/api/core/payables/route"),
    morning: await import("../app/api/core/morning/route"),
    policy: await import("../app/api/core/policy/route"),
    me: await import("../app/api/core/me/route"),
    holds: await import("../app/api/core/holds/route"),
    export: await import("../app/api/core/export/route"),
  };
  const ownerCookie = await door.issueSeat("owner");
  const asOwner = (url = "/x") => new Request(ORIGIN + url, { headers: { cookie: `mavren-seat=${ownerCookie}` } });
  const codes: Record<string, string> = { amaka: "Amaka-journey-code-1", chinedu: "Chinedu-journey-code-1", tunde: "Tunde-journey-code-1", ibrahim: "Ibrahim-journey-code-1", fatima: "Fatima-journey-code-1" };
  const ids: Record<string, string> = { owner: "owner", amaka: "amaka", chinedu: "chinedu", tunde: "tunde", ibrahim: "ibrahim", fatima: "fatima" };
  for (const [id, code] of Object.entries(codes)) {
    const done = await door.giveCode(asOwner(), id, code);
    if ("error" in done) throw new Error(`giveCode ${id}: ${done.error}`);
  }
  const added = await door.addSeat(asOwner(), "Second Finance Person", "finance");
  if ("error" in added) throw new Error("addSeat: " + added.error);
  ids.second = added.person.id;
  const secondCode = "Second-journey-code-1";
  const gave = await door.giveCode(asOwner(), added.person.id, secondCode);
  if ("error" in gave) throw new Error("giveCode second: " + gave.error);
  codes.second = secondCode;
  const added2 = await door.addSeat(asOwner(), "Second Site Person", "site");
  if ("error" in added2) throw new Error("addSeat site2: " + added2.error);
  ids.site2 = added2.person.id;
  codes.site2 = "Site2-journey-code-1";
  const gave2 = await door.giveCode(asOwner(), added2.person.id, codes.site2);
  if ("error" in gave2) throw new Error("giveCode site2: " + gave2.error);
  const cookies: Record<string, string> = { owner: ownerCookie };
  for (const who of Object.keys(codes)) {
    const person = await door.signIn(ids[who], codes[who]);
    if (!person) throw new Error(`signIn ${who} failed`);
    cookies[who] = await door.issueSeat(ids[who]);
  }
  // The owner enrols the phone through the real sign-in steps, so the "six numbers" check on holds uses a real secret.
  const ownerCode = "Owner-journey-code-1234";
  const claim = await door.claimOwner(ownerCode, "");
  if ("error" in claim || claim.step !== "setup" || !claim.secret) throw new Error("claimOwner: " + JSON.stringify(claim));
  const { totp } = await import("../lib/totp");
  const waitToken = decodeURIComponent(/=([^;]*)/.exec(claim.cookie)![1]);
  const finished = await door.finishSignIn(waitToken, totp(claim.secret));
  if ("error" in finished) throw new Error("finishSignIn: " + finished.error);
  // A code can be used once. `later` asks for the code of the next thirty-second step (the server accepts one step either side), so a second use in the same test run is not a replay.
  const ownerSix = (later = 0) => totp(claim.secret!, Date.now() + later * 30000);
  async function call(handler: (r: Request) => Promise<Response> | Response, method: string, path: string, who: Who | null, body?: unknown, extra: Record<string, string> = {}): Promise<Reply> {
    const headers: Record<string, string> = { ...extra };
    if (who) headers.cookie = `mavren-seat=${cookies[who]}`;
    let init: RequestInit = { method, headers };
    if (body instanceof FormData) init = { ...init, body };
    else if (body !== undefined) { headers["content-type"] = "application/json"; init = { ...init, body: JSON.stringify(body) }; }
    const res = await handler(new Request(ORIGIN + path, init));
    const text = await res.text();
    let json: Record<string, any> = {};
    try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
    return { status: res.status, body: json };
  }
  return { door, routes, call, scanner, cookies, ownerSix };
}

export function form(fields: Record<string, string>, file: { name: string; type: string; text: string }): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  f.set("file", new File([file.text], file.name, { type: file.type }));
  return f;
}
