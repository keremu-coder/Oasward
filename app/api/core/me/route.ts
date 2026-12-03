import { isPlatformOperatorInCustomerCompany, liveSeat, readCompany, readCookie, refuseCrossSite, scopeOf } from "@/lib/door.server";
import { coreEnabled } from "@/lib/core.server";
import { whoAmI } from "@/lib/people.server";
import { coreOwner } from "@/lib/support.server";

// Any signed-in seat. Says who this seat is inside the new database and which actions its role allows. Names of actions only.
export async function GET(request: Request) {
  const foreign = refuseCrossSite(request);
  if (foreign) return foreign;
  const person = await liveSeat(readCookie(request));
  if (!person) return Response.json({ error: "Sign in as yourself." }, { status: 401 });
  if (isPlatformOperatorInCustomerCompany(person)) {
    return Response.json({ error: "The Oasward platform operator cannot access a customer's business database." }, { status: 403 });
  }
  if (!coreEnabled()) return Response.json({ error: "This is not switched on yet." }, { status: 503 });
  try {
    const book = await readCompany(person.id, scopeOf(person));
    const company = await coreOwner(person.company, book.name);
    const me = await whoAmI(company, { id: person.id, name: person.name, role: person.role, companyKey: person.company });
    if ("error" in me) return Response.json({ error: me.error }, { status: 403 });
    return Response.json({ role: person.role, permissions: me.permissions, demo: me.demo }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The database did not answer." }, { status: 503 });
  }
}
