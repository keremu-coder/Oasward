import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { withSupportAuth } from "@/lib/core.server";
import { siteOrigin } from "@/lib/site";

const CHALLENGE_COOKIE = "oasward-support-challenge";
const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-oasward-support-session" : "oasward-support-session";
export const CHALLENGE_SECONDS = 5 * 60;
const SESSION_SECONDS = 12 * 60 * 60;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ceremony = {
  kind: "registration" | "login" | "credential";
  challengeId: string;
  challenge: string;
  challengeHash: string;
  inviteHash?: string;
  expiresAt: number;
};

export type SupportSession = {
  id: string;
  token: string;
};

function pepper(): Buffer {
  const value = process.env.OASWARD_SUPPORT_AUTH_PEPPER || "";
  const key = Buffer.from(value.trim(), "base64url");
  if (key.length !== 32) throw new Error("OASWARD_SUPPORT_AUTH_PEPPER must be a base64url-encoded 32-byte key.");
  return key;
}

export function relyingParty(): { origin: string; rpID: string } {
  const url = new URL(siteOrigin());
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("The Oasward support authentication origin must use HTTPS.");
  }
  return { origin: url.origin, rpID: url.hostname };
}

export function sha256(value: string | Buffer): Buffer {
  return createHash("sha256").update(value).digest();
}

export function challengeHash(challenge: string): Buffer {
  return sha256(Buffer.from(challenge, "base64url"));
}

function readCookie(request: Request, name: string): string | null {
  const prefix = `${name}=`;
  const part = (request.headers.get("cookie") || "").split(";").map((item) => item.trim()).find((item) => item.startsWith(prefix));
  if (!part) return null;
  try {
    return decodeURIComponent(part.slice(prefix.length));
  } catch {
    return null;
  }
}

function secureAttribute(): string {
  return process.env.NODE_ENV === "production" ? "; Secure" : "";
}

export function setChallengeCookie(value: string): string {
  return `${CHALLENGE_COOKIE}=${encodeURIComponent(value)}; HttpOnly; Path=/api/support-auth; SameSite=Strict; Max-Age=${CHALLENGE_SECONDS}${secureAttribute()}`;
}

export function clearChallengeCookie(): string {
  return `${CHALLENGE_COOKIE}=; HttpOnly; Path=/api/support-auth; SameSite=Strict; Max-Age=0${secureAttribute()}`;
}

function setSessionCookie(value: string): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_SECONDS}${secureAttribute()}`;
}

function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secureAttribute()}`;
}

export function sealCeremony(ceremony: Ceremony): string {
  const body = Buffer.from(JSON.stringify(ceremony)).toString("base64url");
  const signature = createHmac("sha256", pepper()).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function openCeremony(request: Request, expectedKind: Ceremony["kind"]): Ceremony | null {
  const value = readCookie(request, CHALLENGE_COOKIE);
  if (!value) return null;
  const [body, signature, extra] = value.split(".");
  if (!body || !signature || extra) return null;
  let supplied: Buffer;
  try {
    supplied = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  const expected = createHmac("sha256", pepper()).update(body).digest();
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Ceremony;
    if (parsed.kind !== expectedKind || !UUID.test(parsed.challengeId) ||
        !parsed.challenge || !parsed.challengeHash || parsed.expiresAt <= Date.now()) return null;
    if (expectedKind === "registration" && !parsed.inviteHash) return null;
    return parsed;
  } catch {
    return null;
  }
}

function rateKey(): Buffer {
  const value = process.env.OASWARD_SUPPORT_AUTH_RATE_KEY || "";
  const key = Buffer.from(value.trim(), "base64url");
  if (key.length !== 32) throw new Error("OASWARD_SUPPORT_AUTH_RATE_KEY must be a base64url-encoded 32-byte key.");
  return key;
}

function sourceHash(request: Request, action: string, extra?: string): Buffer[] {
  // Use the platform-set single-address header. Do not trust a client-supplied
  // X-Forwarded-For list, which can be prefixed with attacker-chosen values.
  const candidate = request.headers.get("x-real-ip")?.trim() || "";
  const rawSource = isIP(candidate) ? candidate : "unknown";
  const key = rateKey();
  const values = [`${action}:source:${rawSource}`];
  if (extra) values.push(`${action}:extra:${extra}`);
  return values.map((value) => createHmac("sha256", key).update(value).digest());
}

export async function rateAllowed(request: Request, action: string, extra?: string): Promise<boolean> {
  const keys = sourceHash(request, action, extra);
  return withSupportAuth(async (db) => {
    let allowed = true;
    for (const key of keys) {
      const result = await db.query(
        "select core.take_support_auth_attempt($1::bytea,$2::integer,$3::integer) as allowed",
        [key, 10, 600],
      );
      allowed = allowed && result.rows[0]?.allowed === true;
    }
    return allowed;
  });
}

export function sessionFromRequest(request: Request): SupportSession | null {
  const value = readCookie(request, SESSION_COOKIE);
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 1) return null;
  const id = value.slice(0, dot);
  const token = value.slice(dot + 1);
  if (!UUID.test(id) || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  return { id, token };
}

function issueSessionCookie(sessionId: string, token: string): string {
  return setSessionCookie(`${sessionId}.${token}`);
}

async function createSessionHash(): Promise<{ token: string; hash: Buffer }> {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: sha256(token) };
}

export type AuthRouteResult =
  | { ok: true; options: unknown; cookie: string }
  | { ok: true; operator: { id: string; email: string; displayName: string }; cookies: string[] }
  | { ok: true; session: { id: string; email: string; displayName: string; authenticatedAt: string; expiresAt: string } }
  | { ok: true; cookies: string[] }
  | { ok: false; status: number; error: string };

export async function supportLoginOptions(request: Request): Promise<AuthRouteResult> {
  if (!(await rateAllowed(request, "login"))) return { ok: false, status: 429, error: "Too many sign-in attempts. Try again later." };
  const { rpID } = relyingParty();
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
  const hash = challengeHash(options.challenge);
  const started = await withSupportAuth(async (db) => db.query(
    "select challenge_id from core.begin_support_login($1::bytea)",
    [hash],
  ));
  const challengeId = String(started.rows[0]?.challenge_id || "");
  if (!UUID.test(challengeId)) throw new Error("The support login challenge could not be created.");
  const cookie = setChallengeCookie(sealCeremony({
    kind: "login",
    challengeId,
    challenge: options.challenge,
    challengeHash: hash.toString("base64url"),
    expiresAt: Date.now() + CHALLENGE_SECONDS * 1000,
  }));
  return { ok: true, options, cookie };
}

export async function supportRegistrationOptions(request: Request, inviteToken: string): Promise<AuthRouteResult> {
  const token = inviteToken.trim();
  if (!/^[A-Za-z0-9_-]{32,160}$/.test(token)) return { ok: false, status: 400, error: "This invitation is invalid or has expired." };
  const inviteHash = sha256(token);
  if (!(await rateAllowed(request, "registration", inviteHash.toString("base64url")))) {
    return { ok: false, status: 429, error: "Too many enrollment attempts. Try again later." };
  }
  const { rpID } = relyingParty();
  const invite = await withSupportAuth(async (db) => {
    const result = await db.query(
      "select invite_id, email, display_name from core.read_support_invite($1::bytea)",
      [inviteHash],
    );
    return result.rows[0] ?? null;
  });
  if (!invite) return { ok: false, status: 400, error: "This invitation is invalid or has expired." };
  const generated = await generateRegistrationOptions({
    rpName: "Oasward",
    rpID,
    userName: String(invite.email),
    userDisplayName: String(invite.display_name),
    userID: Buffer.from(String(invite.invite_id).replace(/-/g, ""), "hex"),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const hash = challengeHash(generated.challenge);
  const started = await withSupportAuth(async (db) => db.query(
    "select invite_id, email, display_name, challenge_id from core.begin_support_registration($1::bytea,$2::bytea)",
    [inviteHash, hash],
  ));
  const ceremony = started.rows[0];
  if (!ceremony) return { ok: false, status: 400, error: "This invitation is invalid or has expired." };
  const cookie = setChallengeCookie(sealCeremony({
    kind: "registration",
    challengeId: String(ceremony.challenge_id),
    challenge: generated.challenge,
    challengeHash: hash.toString("base64url"),
    inviteHash: inviteHash.toString("base64url"),
    expiresAt: Date.now() + CHALLENGE_SECONDS * 1000,
  }));
  return { ok: true, options: generated, cookie };
}

export async function supportRegistrationVerify(request: Request, response: RegistrationResponseJSON): Promise<AuthRouteResult> {
  const ceremony = openCeremony(request, "registration");
  if (!ceremony || !ceremony.inviteHash) return { ok: false, status: 401, error: "Restart the invitation enrollment." };
  const inviteHash = ceremony.inviteHash; // checked above; kept in a constant so the check still holds inside the callback below
  if (!(await rateAllowed(request, "registration-verify", inviteHash))) {
    return { ok: false, status: 429, error: "Too many enrollment attempts. Try again later." };
  }
  const { origin, rpID } = relyingParty();
  const verified = await verifyRegistrationResponse({
    response,
    expectedChallenge: ceremony.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  }).catch(() => null);
  if (!verified?.verified || !verified.registrationInfo) return { ok: false, status: 401, error: "The passkey could not be verified." };
  const credential = verified.registrationInfo.credential;
  const session = await createSessionHash();
  const result = await withSupportAuth(async (db) => db.query(
    "select operator_id, session_id, email, display_name, expires_at from core.complete_support_registration($1::bytea,$2::uuid,$3::bytea,$4::text,$5::bytea,$6::bigint,$7::text[],$8::bytea)",
    [
      Buffer.from(inviteHash, "base64url"),
      ceremony.challengeId,
      Buffer.from(ceremony.challengeHash, "base64url"),
      credential.id,
      Buffer.from(credential.publicKey),
      credential.counter,
      credential.transports ?? [],
      session.hash,
    ],
  ));
  const row = result.rows[0];
  if (!row) return { ok: false, status: 401, error: "The invitation could not be completed." };
  const token = session.token;
  const operatorId = String(row.operator_id);
  return {
    ok: true,
    operator: { id: operatorId, email: String(row.email), displayName: String(row.display_name) },
    cookies: [issueSessionCookie(String(row.session_id), token), clearChallengeCookie()],
  };
}

export async function supportLoginVerify(request: Request, response: AuthenticationResponseJSON): Promise<AuthRouteResult> {
  const ceremony = openCeremony(request, "login");
  if (!ceremony) return { ok: false, status: 401, error: "Restart sign-in and try again." };
  if (!(await rateAllowed(request, "login-verify"))) {
    return { ok: false, status: 429, error: "Too many sign-in attempts. Try again later." };
  }
  const { origin, rpID } = relyingParty();
  const challengeHashBuffer = Buffer.from(ceremony.challengeHash, "base64url");
  const credentialResult = await withSupportAuth((db) => db.query(
    "select operator_id, display_name, public_key, sign_count from core.get_support_credential($1::uuid,$2::bytea,$3::text)",
    [ceremony.challengeId, challengeHashBuffer, response.id],
  ));
  const stored = credentialResult.rows[0];
  if (!stored) return { ok: false, status: 401, error: "The passkey could not be verified." };
  const verified = await verifyAuthenticationResponse({
    response,
    expectedChallenge: ceremony.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: {
      id: response.id,
      publicKey: Buffer.from(stored.public_key as Uint8Array),
      counter: Number(stored.sign_count),
    },
  }).catch(() => null);
  if (!verified?.verified) return { ok: false, status: 401, error: "The passkey could not be verified." };
  const session = await createSessionHash();
  const result = await withSupportAuth((db) => db.query(
    "select operator_id, session_id, email, display_name, expires_at from core.complete_support_login($1::uuid,$2::bytea,$3::text,$4::bigint,$5::bytea)",
    [ceremony.challengeId, challengeHashBuffer, response.id, verified.authenticationInfo.newCounter, session.hash],
  ));
  const row = result.rows[0];
  if (!row) return { ok: false, status: 401, error: "The passkey could not be verified." };
  const operatorId = String(row.operator_id);
  const prior = sessionFromRequest(request);
  if (prior) {
    await withSupportAuth((db) => db.query(
      "select core.revoke_support_session($1::uuid,$2::bytea)",
      [prior.id, sha256(prior.token)],
    )).catch(() => undefined);
  }
  return {
    ok: true,
    operator: { id: operatorId, email: String(row.email), displayName: String(row.display_name) },
    cookies: [issueSessionCookie(String(row.session_id), session.token), clearChallengeCookie()],
  };
}

export async function supportSession(request: Request): Promise<AuthRouteResult> {
  const session = sessionFromRequest(request);
  if (!session) return { ok: false, status: 401, error: "Sign in to the Oasward support workspace." };
  const result = await withSupportAuth((db) => db.query(
    "select operator_id, email, display_name, authenticated_at, expires_at from core.read_support_session($1::uuid,$2::bytea)",
    [session.id, sha256(session.token)],
  ));
  const row = result.rows[0];
  if (!row) return { ok: false, status: 401, error: "Your support session has ended. Sign in again." };
  return {
    ok: true,
    session: {
      id: String(row.operator_id),
      email: String(row.email),
      displayName: String(row.display_name),
      authenticatedAt: new Date(String(row.authenticated_at)).toISOString(),
      expiresAt: new Date(String(row.expires_at)).toISOString(),
    },
  };
}

export async function supportLogout(request: Request): Promise<AuthRouteResult> {
  const session = sessionFromRequest(request);
  if (session) {
    await withSupportAuth((db) => db.query(
      "select core.revoke_support_session($1::uuid,$2::bytea)",
      [session.id, sha256(session.token)],
    ));
  }
  return { ok: true, cookies: [clearSessionCookie(), clearChallengeCookie()] };
}
