import { cronAllowed, runSupportSweep } from "@/lib/support-sweep.server";

export const dynamic = "force-dynamic";

// Called once a day by Vercel Cron, which sends Authorization: Bearer <CRON_SECRET>. Anyone else gets a plain 401.
export async function GET(request: Request) {
  if (!cronAllowed(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "Not allowed." }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  try {
    return Response.json({ ok: true, ...(await runSupportSweep()) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The cleanup could not run." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
