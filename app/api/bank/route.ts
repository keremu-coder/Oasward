import { recordSeatRefusal } from "@/lib/seatrefusal.server";
import { alertCompany, confirmCompanyOwnerPhone, isCompanyOwner, liveSeat, readBankLink, readCookie, refuseCrossSite, writeBankLink, scopeOf } from "@/lib/door.server";
import { feedReady, pullAccount, startLink } from "@/lib/feed.server";
import { siteOrigin } from "@/lib/site";

function originOf(_request: Request): string {
  return siteOrigin();
}

function bankCookie(state: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `mavren-bank=${encodeURIComponent(state)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=600${secure}`;
}

export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (!isCompanyOwner(person) && person.role !== "finance") return Response.json({ ready: false, linked: false });
  const link = await readBankLink(await alertCompany(person.id, scopeOf(person)));
  return Response.json({
    ready: feedReady(),
    linked: Boolean(link),
    account: link?.account ? `····${link.account.slice(-4)}` : "",
  });
}

export async function POST(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (!isCompanyOwner(person) && person.role !== "finance") return Response.json({ error: "Only finance or this company's owner can bring the bank in." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { action?: string; email?: string; code?: string } | null;
  if (!body) return Response.json({ error: "Nothing was sent." }, { status: 400 });
  const company = await alertCompany(person.id, scopeOf(person));
  if (body.action === "pull") {
    const link = await readBankLink(company);
    if (!link) return Response.json({ error: "No account is linked yet." }, { status: 404 });
    const pulled = await pullAccount(link.id, link.account);
    if ("error" in pulled) return Response.json({ error: pulled.error }, { status: 502 });
    if (pulled.account && pulled.account !== link.account) await writeBankLink({ id: link.id, account: pulled.account }, company);
    return Response.json({ ok: true, lines: pulled.ok, account: `····${pulled.account.slice(-4)}` });
  }
  if (!isCompanyOwner(person)) {
    await recordSeatRefusal(person, "bank_link");
    return Response.json({ error: "Only this company's owner can link the bank." }, { status: 403 });
  }
  const confirmed = await confirmCompanyOwnerPhone(request, body.code ?? "");
  if ("error" in confirmed) return Response.json({ error: confirmed.error }, { status: confirmed.locked ? 429 : 401 });
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!email.includes("@") || email.length > 80) return Response.json({ error: "Write the email the bank knows." }, { status: 400 });
  const opened = await startLink(originOf(request), "Owner", email, company);
  if ("error" in opened) return Response.json({ error: opened.error }, { status: 502 });
  return Response.json({ url: opened.url }, { headers: { "set-cookie": bankCookie(opened.state) } });
}
