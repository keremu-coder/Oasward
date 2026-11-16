import { readReport } from "@/lib/adopt";
import { createCompanyKey, exportDoor, importDoor, signCompanyReport } from "@/lib/adopt.server";
import { refuseCrossSite } from "@/lib/door.server";
import { serial } from "@/lib/store";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const file = await exportDoor(request);
  if ("error" in file) return Response.json({ error: file.error }, { status: 403 });
  return Response.json(file);
}

export const POST = serial(async (request: Request) => {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { text?: string; file?: string; makeKey?: boolean; privateKey?: string; sign?: boolean } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  if (typeof body.text === "string" && !body.file && !body.makeKey && !body.sign) {
    if (body.text.length < 40 || body.text.length > 20_000) return Response.json({ ok: false, reason: "This is not a book report." });
    return Response.json(readReport(body.text));
  }
  if (body.makeKey) {
    const made = await createCompanyKey(request, body.privateKey ?? "");
    if ("error" in made) return Response.json({ error: made.error }, { status: 400 });
    return Response.json(made);
  }
  if (body.sign) {
    const signed = await signCompanyReport(request, body.privateKey ?? "");
    if ("error" in signed) return Response.json({ error: signed.error }, { status: 400 });
    return Response.json(signed);
  }
  if (typeof body.file === "string") {
    const brought = await importDoor(request, body.file);
    if ("error" in brought) return Response.json({ error: brought.error }, { status: 400 });
    return Response.json(brought);
  }
  return Response.json({ error: "Nothing was sent." }, { status: 400 });
});
