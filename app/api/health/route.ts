import { coreEnabled, withTenant } from "@/lib/core.server";

// For an uptime monitor. Public on purpose and says nothing about any company: only whether the app answers and whether the core database does.
export const dynamic = "force-dynamic";
export async function GET() {
  if (!coreEnabled()) return Response.json({ app: "ok", database: "not configured" }, { headers: { "cache-control": "no-store" } });
  try {
    await withTenant("00000000-0000-0000-0000-000000000000", async (db) => { await db.query("select 1", []); });
    return Response.json({ app: "ok", database: "ok" }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ app: "ok", database: "down" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
