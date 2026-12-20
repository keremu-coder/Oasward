import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { totp } from "./totp";

// The whole authenticator setup through the real routes, with the cookie carried between them the way a browser carries it.
process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-enrol-")));
process.env.MAVREN_SESSION_SECRET = "e".repeat(40);
Object.assign(process.env, { NODE_ENV: "test" }); // NODE_ENV is typed read-only; the value set is the same
delete process.env.MAVREN_STORE;
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ owner: "a long synthetic phrase for the owner" }));

const jar = new Map<string, string>();
function keep(response: Response) {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at), value = pair.slice(at + 1);
    if (/Max-Age=0/i.test(line) || value === "") jar.delete(name); else jar.set(name, value);
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
async function call(route: string, handler: (r: Request) => Promise<Response>, body: unknown, source = "10.20.30.40") {
  const response = await handler(new Request(`https://example.test${route}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", cookie: cookieHeader(), "x-forwarded-for": source } }));
  keep(response);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

test("first sign-in shows a key, and the six numbers the key makes are accepted", async () => {
  const enter = (await import("../app/api/enter/route")).POST;
  const factor = (await import("../app/api/enter/factor/route")).POST;
  const first = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" });
  assert.equal(first.status, 200);
  assert.equal(first.body.step, "setup");
  const secret = String(first.body.secret);
  const done = await call("/api/enter/factor", factor, { code: totp(secret) });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.ok(done.body.step === "face-setup" || done.body.step === "face");
});

test("an owner who is already enrolled is asked for the numbers only, never shown a key again, and a wrong number is refused", async () => {
  jar.clear();
  const enter = (await import("../app/api/enter/route")).POST;
  const factor = (await import("../app/api/enter/factor/route")).POST;
  // The key is already enrolled, so this is the normal second sign-in: the server asks for the numbers only.
  const again = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.41");
  assert.equal(again.body.step, "factor");
  assert.equal(again.body.secret, undefined, "an enrolled owner is never shown a key again");
  assert.equal((await call("/api/enter/factor", factor, { code: "000000" }, "10.20.30.41")).status, 401);
});

test("starting again before finishing keeps the SAME key, so the key already in the app still works", async () => {
  jar.clear();
  const { rmSync } = await import("node:fs");
  rmSync("data/factors.json", { force: true });
  const enter = (await import("../app/api/enter/route")).POST;
  const factor = (await import("../app/api/enter/factor/route")).POST;
  const one = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.42");
  const two = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.42");
  assert.equal(one.body.secret, two.body.secret, "the key does not change on a restart");
  assert.notDeepEqual(one.body.backups, two.body.backups, "the spare codes shown always match the ones the server holds");
  const done = await call("/api/enter/factor", factor, { code: totp(String(one.body.secret)) }, "10.20.30.42");
  assert.equal(done.status, 200, JSON.stringify(done.body));
});

test("no cookie, or a forged one, gets a fresh key, never someone else's", async () => {
  const { rmSync } = await import("node:fs");
  rmSync("data/factors.json", { force: true });
  const enter = (await import("../app/api/enter/route")).POST;
  jar.clear();
  const a = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.43");
  jar.clear();
  const b = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.43");
  assert.notEqual(a.body.secret, b.body.secret, "no cookie, new key");
  jar.set("mavren-wait", "not-a-real-cookie");
  const c = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.43");
  assert.notEqual(b.body.secret, c.body.secret, "a forged cookie is ignored");
});

test("a phone whose clock is out is let in at setup, the offset is remembered, and sign-in allows for it and for the phone being corrected", async () => {
  const { rmSync } = await import("node:fs");
  rmSync("data/factors.json", { force: true });
  const enter = (await import("../app/api/enter/route")).POST;
  const factor = (await import("../app/api/enter/factor/route")).POST;
  jar.clear();
  const begun = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.60");
  const secret = String(begun.body.secret);
  const hourBehind = () => totp(secret, Date.now() - 60 * 60_000);
  const done = await call("/api/enter/factor", factor, { code: hourBehind() }, "10.20.30.60");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.match(String(done.body.note), /about 1 hours? behind|about 60 minutes behind/);
  // A later sign-in: the same out-of-time phone is accepted, and so is a phone that has since been corrected.
  for (const [label, code] of [["out-of-time phone", hourBehind()], ["corrected phone", totp(secret)]] as const) {
    jar.clear();
    const again = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.61");
    assert.equal(again.body.step, "factor", label);
    assert.equal((await call("/api/enter/factor", factor, { code }, "10.20.30.61")).status, 200, label);
  }
  // Wrong numbers are still refused, and the offset does not open the door to numbers from another key.
  jar.clear();
  await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.62");
  assert.equal((await call("/api/enter/factor", factor, { code: "123456" }, "10.20.30.62")).status, 401);
});

test("at setup, numbers from another key, from a clock more than 16 hours out, or not six digits are refused", async () => {
  const { rmSync } = await import("node:fs");
  rmSync("data/factors.json", { force: true });
  const enter = (await import("../app/api/enter/route")).POST;
  const factor = (await import("../app/api/enter/factor/route")).POST;
  const { randomSecret } = await import("./totp");
  jar.clear();
  const begun = await call("/api/enter", enter, { id: "owner", code: "a long synthetic phrase for the owner", company: "home" }, "10.20.30.70");
  const secret = String(begun.body.secret);
  const other = await call("/api/enter/factor", factor, { code: totp(randomSecret()) }, "10.20.30.70");
  assert.equal(other.status, 401);
  assert.match(String(other.body.error), /may hold a different key/);
  const far = await call("/api/enter/factor", factor, { code: totp(secret, Date.now() + 20 * 3_600_000) }, "10.20.30.70");
  assert.equal(far.status, 401);
  const letters = await call("/api/enter/factor", factor, { code: "abcdef" }, "10.20.30.70");
  assert.match(String(letters.body.error), /do not match the key/);
  assert.equal((await call("/api/enter/factor", factor, { code: totp(secret) }, "10.20.30.70")).status, 200, "the right numbers still work");
});
