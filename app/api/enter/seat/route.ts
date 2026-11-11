import { giveCode } from "@/lib/door.server";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: string; code?: string } | null;
  const result = await giveCode(request, body?.id ?? "", body?.code ?? "");
  if ("error" in result) return Response.json({ error: result.error }, { status: 403 });
  return Response.json({ ok: true });
}
