import { alertCompany, liveSeat, readCookie, writeBankLink } from "@/lib/door.server";
import { exchangeCode } from "@/lib/feed.server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const home = `${url.origin}/`;
  const person = await liveSeat(readCookie(request));
  if (!person || person.role !== "chairman") return Response.redirect(`${home}?bank=closed`);
  const code = url.searchParams.get("code") ?? "";
  const exchanged = await exchangeCode(code);
  if ("error" in exchanged) return Response.redirect(`${home}?bank=refused`);
  await writeBankLink({ id: exchanged.id, account: "" }, await alertCompany(person.id));
  return Response.redirect(`${home}?bank=linked`);
}
