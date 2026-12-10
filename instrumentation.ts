// Next calls this for every unhandled server error. See lib/monitor.server.ts for what is and is not sent.
export async function onRequestError(error: unknown, request: { path: string; method: string }): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("./lib/monitor.server");
  await reportError(error, request).catch(() => undefined);
}
