import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { freshAlertIds, publicPoint, vapidJwt } from "./alert";

test("only a new red bill is worth a ping", () => {
  assert.deepEqual(freshAlertIds([{ id: "a" }], [{ id: "a" }, { id: "b" }]), ["b"]);
  assert.deepEqual(freshAlertIds([{ id: "a" }], [{ id: "a" }]), []);
});

test("the phone pass verifies, and the amount is not in it", () => {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const raw = publicPoint(pair.publicKey.export({ type: "spki", format: "der" }));
  assert.equal(Buffer.from(raw, "base64url").length, 65);
  const token = vapidJwt(pem, "https://fcm.googleapis.com", "mailto:support@amanaija.vercel.app", 1_700_000_000);
  const [header, body, signature] = token.split(".");
  assert.equal(JSON.parse(Buffer.from(header, "base64url").toString()).alg, "ES256");
  const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as { aud: string; sub: string };
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.equal(token.includes("kobo") || token.includes("naira"), false);
  assert.equal(
    verify("sha256", Buffer.from(`${header}.${body}`), { key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")),
    true,
  );
  assert.equal(claims.sub.startsWith("mailto:"), true);
});
