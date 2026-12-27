import { listDocuments, openDocument, rescanDocument, reviewDocument, uploadDocument, verifyAccount } from "@/lib/evidence.server";
import { seatCore } from "@/lib/seatcore.server";

// Any signed-in seat. Upload a document, list the documents of one subject, open one (recorded), check it, or use accepted bank proof to verify an account.
export async function GET(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const { company, key, me } = found.ctx;
  const url = new URL(request.url);
  try {
    const file = url.searchParams.get("file");
    if (file) {
      const opened = await openDocument(company, key, me, file);
      if ("error" in opened) return Response.json({ error: opened.error }, { status: 403 });
      return new Response(new Uint8Array(opened.doc.bytes), { headers: { "content-type": opened.doc.mime, "content-disposition": `inline; filename="${opened.doc.name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }
    const [subjectType, subjectRef] = String(url.searchParams.get("subject") ?? "").split(":");
    if (!subjectType || !subjectRef) return Response.json({ error: "Choose what to list." }, { status: 400 });
    return Response.json({ documents: await listDocuments(company, me, subjectType, subjectRef) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const { company, key, me } = found.ctx;
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return Response.json({ error: "Choose a file." }, { status: 400 });
  if (file.size > 2_500_000) return Response.json({ error: "The file is too big. Keep it under 2.5 MB (take the photo at a lower quality)." }, { status: 413 });
  const result = await uploadDocument(company, key, me, { type: form.get("type"), subjectType: form.get("subjectType"), subjectRef: form.get("subjectRef"), name: file.name, mime: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true, id: result.id, scan: result.scan });
}

export async function PUT(request: Request) {
  const found = await seatCore(request);
  if ("response" in found) return found.response;
  const { company, key, me } = found.ctx;
  const body = (await request.json().catch(() => null)) as { action?: unknown; id?: unknown; decision?: unknown; note?: unknown; account?: unknown; letterName?: unknown; exception?: unknown } | null;
  if (body?.action === "rescan") {
    const again = await rescanDocument(company, key, me, String(body.id ?? ""));
    if ("error" in again) return Response.json({ error: again.error }, { status: 400 });
    return Response.json({ ok: true, scan: again.scan });
  }
  const result = body?.action === "verifyAccount" ? await verifyAccount(company, me, String(body.account ?? ""), body.letterName, body.exception) : await reviewDocument(company, me, String(body?.id ?? ""), body?.decision, body?.note);
  if ("error" in result) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ ok: true, ...("stage" in result ? { stage: result.stage } : {}) });
}
