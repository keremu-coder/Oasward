// Shared by the procurement routes: checks the sign-in, finds the seat's company and identity in `core`. Returns a Response on any refusal.
import { liveSeat, readCompany, readCookie, refuseCrossSite, scopeOf } from "./door.server";
import { serial } from "./store";
import { floodGuard } from "./flood";
import { coreEnabled } from "./core.server";
import { whoAmI } from "./people.server";
import { coreOwner, type Owner } from "./support.server";

export type SeatCore = { company: Owner; key: string; me: string; permissions: string[]; role: string };

export async function seatCore(request: Request): Promise<{ ctx: SeatCore } | { response: Response }> {
  const foreign = refuseCrossSite(request);
  if (foreign) return { response: foreign };
  // Every procurement, payment, evidence and bank-link route comes through here, so the flood check runs before the shared lease.
  const flooded = floodGuard(request);
  if (flooded) return { response: flooded };
  // A revoked owner-consent session can move legacy selection home. Keep only that short check serialized.
  const person = await serial(() => liveSeat(readCookie(request)))();
  if (!person) return { response: Response.json({ error: "Sign in as yourself." }, { status: 401 }) };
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
