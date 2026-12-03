// Who a signed-in live-book person is inside `core` (decision D5, option 1). The owner is the recorded owner authority; every other seat gets
// one identity and one role the first time it is needed. The database refuses a seat that changed role or was retired.
import { withTenant } from "./core.server";
import { plainCause } from "./shadow.server";
import type { Owner } from "./support.server";

export type Seat = { id: string; name: string; role: string; companyKey: string };
export type Me = { identity: string; permissions: string[]; demo: boolean };

const WORDS: Record<string, string> = {
  role_changed: "This seat changed role. The owner must retire it and add a new one.",
  seat_retired: "This seat has been retired.",
  unknown_seat_role: "This seat has no role in the new system yet.",
  company_owner_identity_required: "This seat does not hold this company's owner authority.",
};
export const sayWhy = (error: unknown) => WORDS[plainCause(error)] ?? "That did not work. Nothing was changed.";

/** The core identity and the permissions of a signed-in seat. `company` is the core company of that seat. */
// A person's first request can arrive twice at once (a page asks several questions together); both try to create the same core identity and one loses. The loser asks again, which then finds the identity the winner made.
export async function whoAmI(company: Owner, seat: Seat): Promise<Me | { error: string }> {
  const first = await whoAmIOnce(company, seat);
  if (!("error" in first)) return first;
  await new Promise((done) => setTimeout(done, 150));
  return whoAmIOnce(company, seat);
}

async function whoAmIOnce(company: Owner, seat: Seat): Promise<Me | { error: string }> {
  try {
    return await withTenant(company.tenant, async (db) => {
      let identity: string;
      if (seat.role === "chairman") {
        const companyBindingValid =
          company.key !== undefined && seat.companyKey === company.key &&
          (company.key === "home" || /^co-[a-f0-9]{8}$/.test(company.key));
        const isGroupOwner = seat.id === "owner" && companyBindingValid;
        const isCustomerCeo = seat.id === "ceo" && company.key !== "home" && companyBindingValid;
        if (!isGroupOwner && !isCustomerCeo) {
          throw new Error("company_owner_identity_required: this seat is not the recorded owner of this company");
        }
        identity = company.owner;
      } else {
        if (seat.id === "owner" || seat.id === "ceo") {
          throw new Error("company_owner_identity_required: owner seats cannot be mapped as ordinary staff");
        }
        const out = await db.query("select core.legacy_person($1::uuid,$2,$3,$4,$5) as id", [company.tenant, seat.id, seat.name, seat.role, "sign-in"]);
        identity = String(out.rows[0].id);
      }
      const perms = await db.query("select core.my_permissions($1::uuid,$2::uuid) as permissions", [company.tenant, identity]);
      const raw = perms.rows[0]?.permissions;
      // Before migration 035 is applied the question has no answer, and the answer is "not a demo".
      const demo = await db.query("select core.is_demo($1::uuid) as demo", [company.tenant]).then((out) => out.rows[0]?.demo === true).catch(() => false);
      return { identity, permissions: Array.isArray(raw) ? raw.map(String) : [], demo };
    });
  } catch (error) {
    return { error: sayWhy(error) };
  }
}

/** Retires a seat in `core` (call when the seat is removed from the live book). */
export async function retireSeat(company: Owner, seatId: string): Promise<{ ok: true } | { error: string }> {
  try {
    await withTenant(company.tenant, (db) => db.query("select core.legacy_retire($1::uuid,$2,$3)", [company.tenant, seatId, "seat-removed"]));
    return { ok: true };
  } catch (error) {
    return { error: sayWhy(error) };
  }
}
