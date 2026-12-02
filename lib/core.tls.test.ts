import assert from "node:assert/strict";
import test from "node:test";
import { sslFor } from "./core.server";

const PEM = "-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----\\n";

test("with a CA the certificate is verified, in production and outside it", () => {
  for (const NODE_ENV of ["production", "development"]) {
    const out = sslFor({ NODE_ENV, OASWARD_CORE_CA: PEM }) as { rejectUnauthorized: boolean; ca: string };
    assert.equal(out.rejectUnauthorized, true);
    assert.match(out.ca, /CERTIFICATE-----\nABC\n/);
  }
});

test("production without a CA refuses instead of silently skipping verification", () => {
  assert.throws(() => sslFor({ NODE_ENV: "production" }), /OASWARD_CORE_CA is not set/);
  assert.throws(() => sslFor({ NODE_ENV: "production", OASWARD_CORE_ALLOW_UNVERIFIED: "true" }), /refused/);
});

test("only the exact named exception allows unverified production", () => {
  assert.deepEqual(sslFor({ NODE_ENV: "production", OASWARD_CORE_ALLOW_UNVERIFIED: "yes" }), { rejectUnauthorized: false });
});

test("outside production the link stays encrypted but unverified", () => {
  assert.deepEqual(sslFor({ NODE_ENV: "development" }), { rejectUnauthorized: false });
  assert.deepEqual(sslFor({}), { rejectUnauthorized: false });
});
