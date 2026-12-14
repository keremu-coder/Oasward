import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { codeMatches, hashCode, hashSpare, isStrongSpareHash, legacySpareCode, strongSpareCode, totp } from "./totp";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-spare-")));
process.env.MAVREN_SESSION_SECRET = "s".repeat(40);
delete process.env.MAVREN_STORE;
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ owner: "a long synthetic phrase for the owner" }));

test("a new spare code is sixteen characters from a 32-symbol alphabet, four groups of four, never repeating", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const code = strongSpareCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 2000);
  // 16 symbols of 5 bits each is 80 bits, against 32 bits for the older eight hex characters.
  assert.equal(16 * Math.log2(32), 80);
  assert.equal(8 * 4, 32);
});

test("a new spare code is kept as a salted slow hash: two hashes of one code differ, and the code is never in it", () => {
  const code = strongSpareCode();
  const a = hashSpare(code);
  const b = hashSpare(code);
  assert.notEqual(a, b, "salted");
  assert.ok(isStrongSpareHash(a) && a.startsWith("scrypt$"));
  assert.ok(!a.includes(code.replace(/-/g, "")));
});

test("the right code matches however it is typed; a wrong one, another code's, or a shorter one does not", () => {
  const code = strongSpareCode();
  const stored = hashSpare(code);
  assert.equal(codeMatches(stored, code), true);
  assert.equal(codeMatches(stored, code.toLowerCase()), true);
  assert.equal(codeMatches(stored, code.replace(/-/g, "")), true);
  assert.equal(codeMatches(stored, ` ${code} `), true);
  assert.equal(codeMatches(stored, strongSpareCode()), false);
  assert.equal(codeMatches(stored, code.slice(0, -1)), false);
  assert.equal(codeMatches(stored, ""), false);
});

test("spare codes made before this change still verify exactly as before, and are not mistaken for new ones", () => {
  const old = legacySpareCode();
  assert.match(old, /^[0-9A-F]{4}-[0-9A-F]{4}$/);
  const stored = hashCode(old);
  assert.equal(stored.length, 64);
  assert.ok(!isStrongSpareHash(stored));
  assert.equal(codeMatches(stored, old), true);
  assert.equal(codeMatches(stored, old.toLowerCase()), true);
  assert.equal(codeMatches(stored, legacySpareCode()), false);
  assert.equal(codeMatches(stored, strongSpareCode()), false, "a new-format code never opens an old hash");
});

test("the recovery key and invitation codes use the same fast hash as before and still match", () => {
  const key = "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2";
  const stored = hashCode(key.replace(/-/g, ""));
  assert.equal(codeMatches(stored, key.replace(/-/g, "")), true);
  assert.equal(codeMatches(stored, "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ3"), false);
});

test("six typed numbers never cost a slow hash against the eight stored spare codes", () => {
  const stored = Array.from({ length: 8 }, () => hashSpare(strongSpareCode()));
  const started = process.hrtime.bigint();
  for (let i = 0; i < 20; i++) for (const hash of stored) assert.equal(codeMatches(hash, "123456"), false);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < 100, `160 refusals took ${ms.toFixed(1)} ms`);
});

test("through the real routes: setup gives eight new-format codes, one works once at sign-in, and the same one is then refused", async () => {
  const jar = new Map<string, string>();
  const keep = (response: Response) => {
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at), value = pair.slice(at + 1);
      if (/Max-Age=0/i.test(line) || value === "") jar.delete(name); else jar.set(name, value);
    }
  };
  const call = async (route: string, handler: (r: Request) => Promise<Response>, body: unknown, source: string) => {
    const response = await handler(new Request(`https://example.test${route}`, {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), "x-forwarded-for": source },
    }));
    keep(response);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const enter = (await import("../app/api/enter/route")).POST;
  const factor = (await import("../app/api/enter/factor/route")).POST;
  const owner = { id: "owner", code: "a long synthetic phrase for the owner", company: "home" };

  const begun = await call("/api/enter", enter, owner, "10.50.0.1");
  assert.equal(begun.body.step, "setup");
  const backups = begun.body.backups as string[];
  assert.equal(backups.length, 8);
  for (const code of backups) assert.match(code, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
  assert.equal((await call("/api/enter/factor", factor, { code: totp(String(begun.body.secret)) }, "10.50.0.1")).status, 200);

  jar.clear();
  assert.equal((await call("/api/enter", enter, owner, "10.50.0.2")).body.step, "factor");
  const spare = await call("/api/enter/factor", factor, { code: backups[0] }, "10.50.0.2");
  assert.equal(spare.status, 200, JSON.stringify(spare.body));

  jar.clear();
  await call("/api/enter", enter, owner, "10.50.0.3");
  const again = await call("/api/enter/factor", factor, { code: backups[0] }, "10.50.0.3");
  assert.equal(again.status, 401, "a spare code works once");
  jar.clear();
  await call("/api/enter", enter, owner, "10.50.0.4");
  const other = await call("/api/enter/factor", factor, { code: backups[1] }, "10.50.0.4");
  assert.equal(other.status, 200, "the next spare code still works");
});
