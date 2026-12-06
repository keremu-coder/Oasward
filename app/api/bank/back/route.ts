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
  // The bank sends the person back from another site, and a browser withholds SameSite=Strict cookies on that first hop, so the
  // sign-in would look missing and every link would fail. Answer with a page that moves on by itself; the second hop starts
  // here, on this site, and carries the cookies.
  if (url.searchParams.get("go") !== "1") {
    const next = new URL(url);
    next.searchParams.set("go", "1");
    const target = next.toString().replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${target}"><title>Oasward</title><p>One moment.</p>`, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
    });
  }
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