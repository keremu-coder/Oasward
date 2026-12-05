import assert from "node:assert/strict";
import test from "node:test";
import { sslFor, databaseOptions } from "./core.server";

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

test("URL parameters cannot disable verified TLS or replace the configured CA", async () => {
  const { default: pg } = await import("pg");
  for (const query of ["sslmode=no-verify", "sslmode=disable", "ssl=true", "sslmode=require"]) {
    const client = new pg.Client(databaseOptions(`postgres://test:test@db.example.com/app?${query}`, { NODE_ENV: "production", OASWARD_CORE_CA: PEM }));
    assert.deepEqual((client as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl, { ca: PEM.replace(/\\n/g, "\n"), rejectUnauthorized: true });
  }
});
test("a URL host override cannot abuse the unencrypted local exception", () => {
  const out = databaseOptions("postgres://test:test@localhost/app?host=db.example.com", { NODE_ENV: "production" });
  assert.equal(new URL(out.connectionString).searchParams.has("host"), false);
  assert.equal(out.ssl, false);
});
