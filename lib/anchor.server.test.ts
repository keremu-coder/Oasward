import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, test } from "node:test";
import { checkAuditReceipt, sealAuditHead } from "./anchor.server";
import { useCorePool, type Pool } from "./core.server";

function pair() {
  const keys = generateKeyPairSync("ed25519");
  return {
    privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

const current = pair();
const retired = pair();
const KEY = current.privateKey;
const OLD = retired.privateKey;
const HASH = "ab".repeat(32);
const OTHER = "cd".repeat(32);
let n = 0;

function tenant(): string {
  n += 1;
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function company(id = tenant()) {
  return { tenant: id, owner: "22222222-2222-4222-8222-222222222222" };
}

function pool(answer: (sql: string) => { rows: Record<string, unknown>[] }): Pool {
  const db = {
    async query(sql: string) {
      if (sql.startsWith("begin") || sql === "commit" || sql === "rollback" || sql.includes("use_tenant")) return { rows: [] };
      return answer(sql);
    },
    release() {},
  };
  return { query: db.query.bind(db), connect: async () => db };
}

function books(opts: { broken?: unknown; hash?: string | null; seq?: number }) {
  const seq = opts.seq ?? 4;
  const hash = opts.hash === undefined ? HASH : opts.hash;
  return pool((sql) => {
    if (sql.includes("verify_audit_chain")) return { rows: [{ broken: opts.broken ?? null }] };
    if (hash === null) return { rows: [] };
    return { rows: [{ seq: String(seq), hash }] };
  });
}

function env(extra: Record<string, string | undefined> = {}) {
  return { OASWARD_AUDIT_ANCHOR_KEY: KEY, ...extra };
}

describe("audit receipt against a fake database", { concurrency: false }, () => {
  test("a whole chain is signed, the private key stays out of the receipt, and nothing is posted until an https log is set", async () => {
    const id = tenant();
    useCorePool(books({}));
    const calls: string[] = [];
    const sealed = await sealAuditHead(company(id), {
      env: env(),
      now: new Date("2026-12-08T04:00:00.000Z"),
      post: async (url) => { calls.push(url); return { ok: true, status: 200 }; },
    });
    assert.ok(!("error" in sealed));
    if ("error" in sealed) return;
    assert.equal(sealed.copied, false);
    assert.match(sealed.note, /No external log/);
    assert.equal(calls.length, 0);
    assert.equal(sealed.receipt.seq, 4);
    assert.equal(sealed.receipt.hash, HASH);
    assert.equal(sealed.receipt.company, id);
    assert.equal(JSON.stringify(sealed.receipt).includes("PRIVATE KEY"), false);
    useCorePool(null);
  });

  test("a broken chain is not signed and the external log is not called", async () => {
    useCorePool(books({ broken: 3 }));
    let posted = 0;
    const sealed = await sealAuditHead(company(), {
      env: env({ OASWARD_AUDIT_ANCHOR_URL: "https://logs.example/anchor" }),
      now: new Date("2026-12-08T04:10:00.000Z"),
      post: async () => { posted += 1; return { ok: true, status: 200 }; },
    });
    assert.ok("error" in sealed && /broken at entry 3/.test(sealed.error));
    assert.equal(posted, 0);
    useCorePool(null);
  });

  test("an empty history is not signed", async () => {
    useCorePool(books({ hash: null }));
    const sealed = await sealAuditHead(company(), { env: env(), now: new Date("2026-12-08T04:20:00.000Z") });
    assert.ok("error" in sealed && /no audit history/i.test(sealed.error));
    useCorePool(null);
  });

  test("https log success, refusal, timeout, a cleartext address, and a short token", async () => {
    const stamp = (minute: number) => new Date(`2026-12-08T05:${String(minute).padStart(2, "0")}:00.000Z`);
    const run = async (extra: Record<string, string | undefined>, post: (url: string, init: { body: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number }>, minute: number) => {
      useCorePool(books({}));
      return sealAuditHead(company(), { env: env(extra), now: stamp(minute), post });
    };
    const bodies: string[] = [];
    const headers: Record<string, string>[] = [];
    const token = "t".repeat(20);
    const ok = await run({ OASWARD_AUDIT_ANCHOR_URL: "https://logs.example/anchor", OASWARD_AUDIT_ANCHOR_TOKEN: token }, async (_url, init) => {
      bodies.push(init.body); headers.push(init.headers); return { ok: true, status: 200 };
    }, 1);
    assert.ok(!("error" in ok) && ok.copied);
    assert.equal(headers[0].authorization, `Bearer ${token}`);
    assert.equal(bodies[0].includes("PRIVATE KEY"), false);
    assert.equal(bodies[0].includes(token), false);
    const refused = await run({ OASWARD_AUDIT_ANCHOR_URL: "https://logs.example/anchor" }, async () => ({ ok: false, status: 500 }), 2);
    assert.ok(!("error" in refused) && refused.copied === false && /did not accept/.test(refused.note));
    const down = await run({ OASWARD_AUDIT_ANCHOR_URL: "https://logs.example/anchor" }, async () => { throw new Error("timeout"); }, 3);
    assert.ok(!("error" in down) && down.copied === false && /could not be reached/.test(down.note));
    let posted = 0;
    const clear = await run({ OASWARD_AUDIT_ANCHOR_URL: "http://logs.example/anchor" }, async () => { posted += 1; return { ok: true, status: 200 }; }, 4);
    assert.ok(!("error" in clear) && clear.copied === false && posted === 0);
    const password = await run({ OASWARD_AUDIT_ANCHOR_URL: "https://user:secret@logs.example/anchor" }, async () => { posted += 1; return { ok: true, status: 200 }; }, 5);
    assert.ok(!("error" in password) && password.copied === false && posted === 0 && !password.note.includes("secret"));
    const short = await run({ OASWARD_AUDIT_ANCHOR_URL: "https://logs.example/anchor", OASWARD_AUDIT_ANCHOR_TOKEN: "tiny" }, async () => { posted += 1; return { ok: true, status: 200 }; }, 6);
    assert.ok(!("error" in short) && short.copied === false && posted === 0);
    useCorePool(null);
  });

  test("a second seal for the same company inside half a minute is refused", async () => {
    const id = tenant();
    useCorePool(books({}));
    const now = new Date("2026-12-08T06:00:00.000Z");
    const first = await sealAuditHead(company(id), { env: env(), now });
    const second = await sealAuditHead(company(id), { env: env(), now: new Date(now.getTime() + 1000) });
    const later = await sealAuditHead(company(id), { env: env(), now: new Date(now.getTime() + 31_000) });
    assert.ok(!("error" in first));
    assert.ok("error" in second && /half a minute/.test(second.error));
    assert.ok(!("error" in later));
    useCorePool(null);
  });

  test("a kept receipt detects an unchanged entry, a rewritten entry, a removed entry, and a later break", async () => {
    const id = tenant();
    useCorePool(books({}));
    const sealed = await sealAuditHead(company(id), { env: env(), now: new Date("2026-12-08T06:10:00.000Z") });
    assert.ok(!("error" in sealed));
    if ("error" in sealed) return;
    useCorePool(books({ hash: HASH }));
    const intact = await checkAuditReceipt(company(id), sealed.receipt, { env: env() });
    assert.ok(!("error" in intact) && intact.verdict === "intact" && intact.chainBrokenAt === null);
    useCorePool(books({ hash: OTHER }));
    const rewritten = await checkAuditReceipt(company(id), sealed.receipt, { env: env() });
    assert.ok(!("error" in rewritten) && rewritten.verdict === "rewritten");
    useCorePool(books({ hash: null }));
    const missing = await checkAuditReceipt(company(id), sealed.receipt, { env: env() });
    assert.ok(!("error" in missing) && missing.verdict === "missing");
    useCorePool(books({ hash: HASH, broken: 9 }));
    const later = await checkAuditReceipt(company(id), sealed.receipt, { env: env() });
    assert.ok(!("error" in later) && later.verdict === "intact" && later.chainBrokenAt === 9 && /entry 9/.test(later.note));
    useCorePool(null);
  });

  test("a forged receipt and another company's receipt never read this company's chain", async () => {
    const id = tenant();
    useCorePool(books({}));
    const sealed = await sealAuditHead(company(id), { env: env(), now: new Date("2026-12-08T06:20:00.000Z") });
    assert.ok(!("error" in sealed));
    if ("error" in sealed) return;
    useCorePool(null);
    const flipped = { ...sealed.receipt, signature: Buffer.from("not-the-signature").toString("base64") };
    const forged = await checkAuditReceipt(company(id), flipped, { env: env() });
    assert.ok(!("error" in forged) && forged.verdict === "forged");
    const other = await checkAuditReceipt(company(), sealed.receipt, { env: env() });
    assert.ok("error" in other && /different company/.test(other.error));
    const noKey = await checkAuditReceipt(company(id), sealed.receipt, { env: {} });
    assert.ok("error" in noKey && /not set/.test(noKey.error) && !noKey.error.includes("PRIVATE KEY"));
  });

  test("a retired key can check an old receipt but cannot sign a new one", async () => {
    const id = tenant();
    useCorePool(books({ hash: HASH, seq: 2 }));
    const oldSealed = await sealAuditHead(company(id), { env: { OASWARD_AUDIT_ANCHOR_KEY: OLD }, now: new Date("2026-12-08T06:30:00.000Z") });
    assert.ok(!("error" in oldSealed));
    if ("error" in oldSealed) return;
    const checked = await checkAuditReceipt(company(id), oldSealed.receipt, { env: { OASWARD_AUDIT_ANCHOR_KEY: KEY, OASWARD_AUDIT_ANCHOR_KEY_OLD: OLD } });
    assert.ok(!("error" in checked) && checked.verdict === "intact");
    const onlyOld = await sealAuditHead(company(), { env: { OASWARD_AUDIT_ANCHOR_KEY_OLD: OLD }, now: new Date("2026-12-08T06:40:00.000Z") });
    assert.ok("error" in onlyOld && /not set/.test(onlyOld.error));
    useCorePool(pool(() => ({ rows: [{ broken: null, seq: "4", hash: "nope" }] })));
    const ugly = await sealAuditHead(company(), { env: env(), now: new Date("2026-12-08T06:42:00.000Z") });
    assert.ok("error" in ugly && /audit head was not/.test(ugly.error));
    useCorePool(null);
  });

  test("a database that does not answer does not claim a signature", async () => {
    useCorePool({ query: async () => { throw new Error("down"); }, connect: async () => { throw new Error("down"); } });
    const sealed = await sealAuditHead(company(), { env: env(), now: new Date("2026-12-08T07:00:00.000Z") });
    assert.ok("error" in sealed && /did not answer/.test(sealed.error) && !sealed.error.includes("down"));
    useCorePool(null);
  });
});
