import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:net";
import { EICAR, scanClamd, scanFile, scanHttp, scanSimulated, scannerKind } from "./scan.server";

// A protocol-faithful stand-in for clamd: reads zINSTREAM and its length-prefixed chunks, answers like clamd does.
// It is NOT ClamAV. These tests prove our side of the protocol; a real clamd has not been run here (none can be installed in this sandbox).
function fakeClamd(answer: (body: Buffer) => string | null): Promise<{ server: Server; port: number; seen: Buffer[] }> {
  const seen: Buffer[] = [];
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buf = Buffer.alloc(0);
      socket.on("data", (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.subarray(0, 10).toString() !== "zINSTREAM\0") return;
        let at = 10; const parts: Buffer[] = [];
        for (;;) {
          if (buf.length < at + 4) return;
          const n = buf.readUInt32BE(at); at += 4;
          if (n === 0) break;
          if (buf.length < at + n) return;
          parts.push(buf.subarray(at, at + n)); at += n;
        }
        const body = Buffer.concat(parts); seen.push(body);
        const reply = answer(body);
        if (reply !== null) socket.write(reply + "\0");
        socket.end();
      });
    }).listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as { port: number }).port, seen }));
  });
}
const envFor = (port: number) => ({ OASWARD_CLAMD_HOST: "127.0.0.1", OASWARD_CLAMD_PORT: String(port) });

test("clamd: a clean answer is clean, and the whole file arrives in chunks", async () => {
  const big = Buffer.alloc(30000, 7);
  const f = await fakeClamd((b) => (b.equals(big) ? "stream: OK" : "stream: Wrong FOUND"));
  const v = await scanClamd(big, envFor(f.port));
  f.server.close();
  assert.equal(v.verdict, "clean"); assert.equal(f.seen.length, 1); assert.ok(f.seen[0].equals(big));
});

test("clamd: a FOUND answer is infected and names the signature", async () => {
  const f = await fakeClamd(() => "stream: Eicar-Test-Signature FOUND");
  const v = await scanClamd(Buffer.from(EICAR), envFor(f.port));
  f.server.close();
  assert.deepEqual([v.verdict, v.detail], ["infected", "Eicar-Test-Signature"]);
});

test("clamd: every answer that is not a clear OK is failed, never clean", async () => {
  for (const reply of ["stream: ERROR", "INSTREAM size limit exceeded. ERROR", "stream: OK but not really", "OK", "", "garbage"]) {
    const f = await fakeClamd(() => reply);
    const v = await scanClamd(Buffer.from("x"), envFor(f.port));
    f.server.close();
    assert.equal(v.verdict, "failed", `reply ${JSON.stringify(reply)}`);
  }
});

test("clamd: no answer, a closed connection and an unreachable host are failed", async () => {
  const silent = await fakeClamd(() => null);
  assert.equal((await scanClamd(Buffer.from("x"), envFor(silent.port), 300)).verdict, "failed");
  silent.server.close();
  const gone = await fakeClamd(() => "stream: OK"); const port = gone.port; gone.server.close();
  assert.equal((await scanClamd(Buffer.from("x"), envFor(port), 1000)).verdict, "failed");
});

const reply = (ok: boolean, body: unknown) => async () => ({ ok, json: async () => body });
test("http scanner: clean and infected answers, everything else failed", async () => {
  const env = { OASWARD_SCAN_URL: "https://scan.example", OASWARD_SCAN_KEY: "k".repeat(20) };
  assert.equal((await scanHttp(Buffer.from("x"), env, reply(true, { status: "clean", version: "9" }))).verdict, "clean");
  const bad = await scanHttp(Buffer.from("x"), env, reply(true, { status: "infected", signature: "Win.Test" }));
  assert.deepEqual([bad.verdict, bad.detail], ["infected", "Win.Test"]);
  for (const r of [reply(false, { status: "clean" }), reply(true, { status: "ok" }), reply(true, {}), reply(true, null), reply(true, { status: "CLEAN" }), async () => { throw new Error("down"); }]) {
    assert.equal((await scanHttp(Buffer.from("x"), env, r as never)).verdict, "failed");
  }
});

test("which scanner runs: clamd, http, or none", async () => {
  assert.equal(scannerKind({}), null);
  assert.equal(scannerKind({ OASWARD_SCAN_URL: "https://x" }), null, "a URL without a key is not a scanner");
  assert.equal(scannerKind({ OASWARD_SCAN_URL: "https://x", OASWARD_SCAN_KEY: "k" }), "http");
  assert.equal(scannerKind({ OASWARD_CLAMD_HOST: "h" }), "clamd");
});

test("no scanner: a real company's file gets no verdict (stays pending); a demo company gets a labelled simulated one", async () => {
  assert.equal(await scanFile(Buffer.from("%PDF-1.4"), false, {}), null);
  const demo = await scanFile(Buffer.from("%PDF-1.4"), true, {});
  assert.deepEqual([demo?.verdict, demo?.engine], ["clean", "simulated"]);
  assert.equal((await scanFile(Buffer.from(`%PDF-1.4 ${EICAR}`), true, {}))?.verdict, "infected");
  assert.equal(scanSimulated(Buffer.from("anything else")).verdict, "clean");
});
