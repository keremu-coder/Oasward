import { issueCertificate, readCertificate } from "@/lib/cert";
import { recordState } from "@/lib/centre";
import { isCompanyOwner, liveSeat, readCompany, readCookie, readLedger, refuseCrossSite, scopeOf } from "@/lib/door.server";

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (!isCompanyOwner(person)) return Response.json({ error: "Only this company's owner can issue the certificate." }, { status: 403 });
  try {
    const [company, ledger] = await Promise.all([readCompany(person.id, scopeOf(person)), readLedger(scopeOf(person))]);
    const history = recordState(ledger.audit);
    const text = issueCertificate({
      company: company.live ? company.name : "Practice book",
      at: new Date().toISOString(),
      history,
      lines: ledger.audit.length,
      tip: history === "intact" ? ledger.audit[0]?.link || "intact" : history,
    });
    return Response.json({ text });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The certificate was not signed.";
    return Response.json({ error: message }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const body = (await request.json().catch(() => null)) as { text?: string } | null;
  const text = typeof body?.text === "string" ? body.text : "";
  if (text.length < 40 || text.length > 4000) return Response.json({ ok: false, reason: "This is not a certificate." });
  return Response.json(readCertificate(text));
}
