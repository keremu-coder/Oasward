// Error alerts (launch gate 13). When a request fails on the server, one small message goes to an https address the founder chooses (OASWARD_ERROR_WEBHOOK_URL).
// The message holds only: when, which kind of page or route, the method, the error name and Next's error digest. Never the request body, headers, cookies, query string,
// the person, the company, or the error text (error text can contain data). Without the variable nothing is sent.
const WINDOW_MS = 60_000;
const MAX_PER_ROUTE = 1;
const MAX_ROUTES = 200;
const sent = new Map<string, number>();

/** Turns ids into a placeholder so a route can be named without naming a company or record. */
export function routeShape(path: string): string {
  const clean = path.split("?")[0].split("#")[0].slice(0, 120);
  return clean.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id").replace(/\/[0-9]{2,}(?=\/|$)/g, "/:n").replace(/\/[A-Za-z0-9_-]{24,}(?=\/|$)/g, "/:token");
}

export function webhookUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export type ErrorReport = { at: string; route: string; method: string; kind: string; digest: string | null };

export function buildReport(error: unknown, request: { path: string; method: string }, now = new Date()): ErrorReport {
  const e = error as { name?: unknown; digest?: unknown } | null;
  const kind = typeof e?.name === "string" ? e.name.replace(/[^A-Za-z0-9_]/g, "").slice(0, 40) || "Error" : "Error";
  const digest = typeof e?.digest === "string" ? e.digest.replace(/[^A-Za-z0-9]/g, "").slice(0, 40) || null : null;
  return { at: now.toISOString(), route: routeShape(request.path), method: request.method.replace(/[^A-Z]/g, "").slice(0, 8), kind, digest };
}

/** True when this report should go out now: at most one per route per minute, and the table cannot grow without bound. */
export function shouldSend(route: string, nowMs = Date.now()): boolean {
  if (sent.size > MAX_ROUTES) for (const [k, t] of sent) if (nowMs - t > WINDOW_MS) sent.delete(k);
  if (sent.size > MAX_ROUTES) return false;
  const last = sent.get(route);
  if (last !== undefined && nowMs - last < WINDOW_MS / MAX_PER_ROUTE) return false;
  sent.set(route, nowMs);
  return true;
}

export async function reportError(error: unknown, request: { path: string; method: string }, env: Record<string, string | undefined> = process.env): Promise<"sent" | "skipped" | "failed"> {
  const url = webhookUrl(env.OASWARD_ERROR_WEBHOOK_URL);
  if (!url) return "skipped";
  const report = buildReport(error, request);
  if (!shouldSend(report.route)) return "skipped";
  try {
    const res = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(3000),
      body: JSON.stringify({ text: `Oasward server error ${report.method} ${report.route} (${report.kind}${report.digest ? `, ${report.digest}` : ""}) at ${report.at}`, ...report }),
    });
    return res.ok ? "sent" : "failed";
  } catch { return "failed"; }
}

export function resetMonitorForTests(): void { sent.clear(); }
