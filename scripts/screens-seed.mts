// Creates the seats the screen test signs in as, in the same data folder the built app reads. Run from the repository root with the database settings set.
// Writes cookies to the file named by SCREENS_SEED. Real signed cookies, nothing faked.
import { writeFileSync } from "node:fs";
import { addSeat, giveCode, issueSeat, signIn } from "../lib/door.server";

const ownerCookie = await issueSeat("owner");
const asOwner = () => new Request("https://localhost:3443/x", { headers: { cookie: `mavren-seat=${ownerCookie}` } });
const out: Record<string, string> = { owner: ownerCookie };
for (const [key, name, role] of [["site", "Screen Test Site", "site"], ["finance", "Screen Test Finance", "finance"]] as const) {
  const added = await addSeat(asOwner(), name, role);
  if ("error" in added) throw new Error(`addSeat ${key}: ${added.error}`);
  const code = `Screens-${key}-code-12345`;
  const gave = await giveCode(asOwner(), added.person.id, code);
  if ("error" in gave) throw new Error(`giveCode ${key}: ${gave.error}`);
  if (!(await signIn(added.person.id, code))) throw new Error(`signIn ${key}`);
  out[key] = await issueSeat(added.person.id);
}
writeFileSync(process.env.SCREENS_SEED ?? "/tmp/screens-seed.json", JSON.stringify(out));
console.log("seeded seats:", Object.keys(out).join(", "));
process.exit(0);
