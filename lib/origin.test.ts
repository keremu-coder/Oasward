import assert from "node:assert/strict";
import test from "node:test";
import { assertSealed, crossSite, relyingParty } from "./door.server";

const env = process.env as Record<string, string | undefined>;

test("passkeys stay on MAVREN_ORIGIN and another site is refused", () => {
  const prevOrigin = env.MAVREN_ORIGIN;
  const prevNode = env.NODE_ENV;
  env.NODE_ENV = "production";
  env.MAVREN_ORIGIN = "https://pay.example.com";
  try {
    const party = relyingParty(new Request("https://evil.example/api/enter"));
    assert.equal(party.origin, "https://pay.example.com");
    assert.equal(party.rpID, "pay.example.com");
    const bad = new Request("https://pay.example.com/api/ledger", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    assert.equal(crossSite(bad), true);
    const sibling = new Request("https://pay.example.com/api/ledger", {
      method: "POST",
      headers: { "sec-fetch-site": "same-site" },
    });
    assert.equal(crossSite(sibling), true);
    const ok = new Request("https://pay.example.com/api/ledger", {
      method: "POST",
      headers: { origin: "https://pay.example.com", "sec-fetch-site": "same-origin" },
    });
    assert.equal(crossSite(ok), false);
    const forged = new Request("https://pay.example.com/api/ledger", {
      method: "POST",
      headers: { origin: "https://evil.example", "sec-fetch-site": "same-origin" },
    });
    assert.equal(crossSite(forged), true);
    assert.throws(() => assertSealed("{"), /not sealed/);
  } finally {
    if (prevOrigin === undefined) delete env.MAVREN_ORIGIN;
    else env.MAVREN_ORIGIN = prevOrigin;
    if (prevNode === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = prevNode;
  }
});

test("production without MAVREN_ORIGIN stays on the bought domain", () => {
  const prevOrigin = env.MAVREN_ORIGIN;
  const prevNode = env.NODE_ENV;
  env.NODE_ENV = "production";
  delete env.MAVREN_ORIGIN;
  try {
    const party = relyingParty(new Request("https://evil.example/api/enter"));
    assert.equal(party.origin, "https://oasward.com");
    assert.equal(party.rpID, "oasward.com");
  } finally {
    if (prevOrigin === undefined) delete env.MAVREN_ORIGIN;
    else env.MAVREN_ORIGIN = prevOrigin;
    if (prevNode === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = prevNode;
  }
});

test("a vercel.app setting is not the public address", () => {
  const prevOrigin = env.MAVREN_ORIGIN;
  env.MAVREN_ORIGIN = "https://oasward.vercel.app";
  try {
    const party = relyingParty(new Request("https://oasward.vercel.app/api/enter"));
    assert.equal(party.origin, "https://oasward.com");
    assert.equal(party.rpID, "oasward.com");
  } finally {
    if (prevOrigin === undefined) delete env.MAVREN_ORIGIN;
    else env.MAVREN_ORIGIN = prevOrigin;
  }
});
