// Shared by the procurement routes: checks the sign-in, finds the seat's company and identity in `core`. Returns a Response on any refusal.
import { isPlatformOperatorInCustomerCompany, liveSeat, readCompany, readCookie, refuseCrossSite, scopeOf } from "./door.server";
import { coreEnabled } from "./core.server";
import { whoAmI } from "./people.server";
import { coreOwner, type Owner } from "./support.server";

export type SeatCore = { company: Owner; key: string; me: string; permissions: string[]; role: string };

export async function seatCore(request: Request): Promise<{ ctx: SeatCore } | { response: Response }> {
  const foreign = refuseCrossSite(request);
  if (foreign) return { response: foreign };
  const person = await liveSeat(readCookie(request));
  if (!person) return { response: Response.json({ error: "Sign in as yourself." }, { status: 401 }) };
  if (isPlatformOperatorInCustomerCompany(person)) {
    return { response: Response.json({ error: "The Oasward platform operator cannot access a customer's business database." }, { status: 403 }) };
  }
  if (!coreEnabled()) return { response: Response.json({ error: "This is not switched on yet." }, { status: 503 }) };
  try {
    const book = await readCompany(person.id, scopeOf(person));
    const company = await coreOwner(person.company, book.name);
    const me = await whoAmI(company, { id: person.id, name: person.name, role: person.role, companyKey: person.company });
    if ("error" in me) return { response: Response.json({ error: me.error }, { status: 403 }) };
    return { ctx: { company, key: person.company, me: me.identity, permissions: me.permissions, role: person.role } };
  } catch {
    return { response: Response.json({ error: "The database did not answer." }, { status: 503 }) };
  }
}
