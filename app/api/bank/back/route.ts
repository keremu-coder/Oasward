import { alertCompany, liveSeat, readCookie, writeBankLink, isOwner, scopeOf } from "@/lib/door.server";
import { bankTicketOk, exchangeCode } from "@/lib/feed.server";
import { siteOrigin } from "@/lib/site";

function clearBank(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `mavren-bank=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure}`;
}

export async function GET(request: Request) {
  const home = `${siteOrigin()}/`;
  const url = new URL(request.url);
  const person = await liveSeat(readCookie(request));
  if (!person || !isOwner(person)) return Response.redirect(`${home}?bank=closed`);
  const state = url.searchParams.get("state") ?? "";
  if (!bankTicketOk(state, readCookie(request, "mavren-bank") ?? "")) return Response.redirect(`${home}?bank=closed`);
  const code = url.searchParams.get("code") ?? "";
  const exchanged = await exchangeCode(code);
  if ("error" in exchanged) {
    return new Response(null, { status: 302, headers: { location: `${home}?bank=refused`, "set-cookie": clearBank() } });
  }
  await writeBankLink({ id: exchanged.id, account: "" }, await alertCompany(person.id, scopeOf(person)));
  return new Response(null, { status: 302, headers: { location: `${home}?bank=linked`, "set-cookie": clearBank() } });
}