// Malware scanning for uploaded evidence. File type, size and first-byte checks are NOT scanning; this is.
// A verdict of "clean" can come only from a scanner that answered clearly. No answer, a timeout, or an answer in a shape we do not know is "failed", never clean.
// Two real engines are supported: a ClamAV daemon (clamd) over TCP, and a generic HTTP scan service. A demo company uses a simulated scanner that is labelled as one.
import { connect } from "node:net";

export type Verdict = { verdict: "clean" | "infected" | "failed"; engine: string; version?: string; detail: string };
export type Env = Record<string, string | undefined>;
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const FAIL = (engine: string, detail: string): Verdict => ({ verdict: "failed", engine, detail });

/** Which engine is configured, if any. Nothing configured means the file stays pending: it is not scanned, and the app says so. */
export function scannerKind(env: Env = process.env): "clamd" | "http" | null {
  if (env.OASWARD_CLAMD_HOST) return "clamd";
  if (env.OASWARD_SCAN_URL && env.OASWARD_SCAN_KEY) return "http";
  return null;
}

/** The clamd INSTREAM protocol: "zINSTREAM\0", then chunks of (4-byte big-endian length + data), then a zero length. The reply is "stream: OK", "stream: <name> FOUND" or "... ERROR". */
export function scanClamd(bytes: Buffer, env: Env = process.env, timeoutMs = 20000): Promise<Verdict> {
  const engine = "clamav";
  const host = String(env.OASWARD_CLAMD_HOST);
  const port = Number(env.OASWARD_CLAMD_PORT ?? 3310);
  return new Promise((resolve) => {
    let reply = "";
    let done = false;
    const finish = (v: Verdict) => { if (!done) { done = true; socket.destroy(); resolve(v); } };
    const socket = connect({ host, port });
    socket.setTimeout(timeoutMs, () => finish(FAIL(engine, "the scanner did not answer in time")));
    socket.on("error", () => finish(FAIL(engine, "the scanner could not be reached")));
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let at = 0; at < bytes.length; at += 8192) {
        const chunk = bytes.subarray(at, at + 8192);
        const size = Buffer.alloc(4); size.writeUInt32BE(chunk.length);
        socket.write(size); socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on("data", (data) => { reply += data.toString("latin1"); });
    socket.on("end", () => {
      const text = reply.replace(/\0/g, "").trim();
      if (/^stream: OK$/.test(text)) return finish({ verdict: "clean", engine, detail: "no signature matched" });
      const found = /^stream: (.{1,120}) FOUND$/.exec(text);
      if (found) return finish({ verdict: "infected", engine, detail: found[1] });
      finish(FAIL(engine, "the scanner gave an answer we do not recognise"));
    });
    socket.on("close", () => finish(FAIL(engine, "the scanner closed without an answer")));
  });
}

/** A generic HTTP scan service: POST the bytes, get { status: "clean" | "infected", signature?, engine?, version? }. Anything else is failed. */
export async function scanHttp(bytes: Buffer, env: Env = process.env, fetcher: Fetch = fetch as unknown as Fetch): Promise<Verdict> {
  const engine = "scan-service";
  try {
    const res = await fetcher(`${String(env.OASWARD_SCAN_URL).replace(/\/+$/, "")}/scan`, { method: "POST", headers: { authorization: `Bearer ${env.OASWARD_SCAN_KEY}`, "content-type": "application/octet-stream" }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(20000) });
    if (!res.ok) return FAIL(engine, "the scan service refused the file");
    const data = (await res.json().catch(() => null)) as { status?: unknown; signature?: unknown; version?: unknown } | null;
    const version = typeof data?.version === "string" ? data.version.slice(0, 40) : undefined;
    if (data?.status === "clean") return { verdict: "clean", engine, version, detail: "no threat found" };
    if (data?.status === "infected") return { verdict: "infected", engine, version, detail: typeof data.signature === "string" ? data.signature.slice(0, 120) : "threat found" };
    return FAIL(engine, "the scan service gave an answer we do not recognise");
  } catch {
    return FAIL(engine, "the scan service could not be reached");
  }
}

/** For a demonstration company only. It finds the standard EICAR test string and nothing else, and says it is simulated. The database refuses it on a real company. */
export function scanSimulated(bytes: Buffer): Verdict {
  return bytes.toString("latin1").includes(EICAR)
    ? { verdict: "infected", engine: "simulated", detail: "EICAR test file (demonstration scan)" }
    : { verdict: "clean", engine: "simulated", detail: "demonstration scan: nothing real was checked" };
}

/** The verdict for a file, or null when no scanner is set up (the file then stays pending and quarantined). */
export async function scanFile(bytes: Buffer, demo: boolean, env: Env = process.env, fetcher?: Fetch): Promise<Verdict | null> {
  const kind = scannerKind(env);
  if (kind === "clamd") return scanClamd(bytes, env);
  if (kind === "http") return scanHttp(bytes, env, fetcher);
  return demo ? scanSimulated(bytes) : null;
}
