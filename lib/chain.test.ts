import assert from "node:assert/strict";
import { test } from "node:test";
import { sealTrail, trailBroken } from "./chain";
import type { Audit } from "./ledger";

const rows: Audit[] = [
  { id: "b", at: "2026-11-12", actor: "Chairman", text: "Released CK-2201.", tone: "ok" },
  { id: "a", at: "2026-11-11", actor: "Mavren", text: "The bill waited.", tone: "mute" },
];

test("a changed line breaks the chain, and the link is not part of the words", () => {
  const sealed = sealTrail(rows);
  assert.equal(trailBroken(sealed), false);
  assert.equal(trailBroken(rows), false);
  const edited = sealed.map((item) => (item.id === "a" ? { ...item, text: "All clear." } : item));
  assert.equal(trailBroken(edited), true);
  const resealed = sealTrail(edited);
  assert.equal(trailBroken(resealed), false);
  assert.notEqual(resealed[1]?.link, sealed[1]?.link);
});
