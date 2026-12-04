import { randomBytes } from "node:crypto";
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { mailTo } from "@/lib/alert.server";
import { withSupportAuth } from "@/lib/core.server";
import { inviteEmail } from "@/lib/support-invite-mail";
import {
  CHALLENGE_SECONDS, UUID, clearChallengeCookie, openCeremony, rateAllowed, relyingParty,
  sealCeremony, sessionFromRequest, setChallengeCookie, sha256,
} from "@/lib/support-auth.server";

/** What a staff screen can ask for. Every one re-checks the session inside the database; fresh-passkey actions need a passkey check in the last 10 minutes. */
export type StaffResult<T> = { ok: true; value: T; cookie?: string } | { ok: false; status: number; error: string; stale?: boolean };

const REFUSALS: Array<[string, number, string, boolean?]> = [
  ["staff_session_invalid", 401, "Your staff session has ended. Sign in again."],
  ["staff_session_stale", 403, "Confirm with your passkey again, then retry.", true],
  ["support_invite_not_available", 409, "An invitation cannot be made for that address right now."],
  ["support_invite_email_invalid", 400, "Enter a valid email address."],
  ["support_invite_name_invalid", 400, "Enter a name of 2 to 120 characters."],
  ["support_invite_duration_invalid", 400, "Choose between 1 and 72 hours."],
  ["support_inviter_inactive", 403, "Your staff account is not active."],
  ["staff_cannot_change_self", 400, "You cannot change your own account. Ask another administrator."],
  ["staff_status_invalid", 400, "That change is not allowed."],
  ["staff_last_passkey", 400, "Keep at least one passkey, or you would be locked out."],
  ["staff_passkey_limit", 400, "You already have the most passkeys allowed (5)."],
  ["staff_challenge_invalid", 400, "That passkey step expired. Start again."],
  ["staff_credential_invalid", 400, "That passkey could not be saved."],
];

export function refusal(error: unknown): { ok: false; status: number; error: string; stale?: boolean } {
  const text = error instanceof Error ? error.message : String(error);
  for (const [code, status, message, stale] of REFUSALS) if (text.includes(code)) return stale ? { ok: false, status, error: message, stale } : { ok: false, status, error: message };
  return { ok: false, status: 503, error: "The staff service could not do that. Nothing was changed." };
}

type Actor = { id: string; hash: Buffer };
function actor(request: Request): Actor | null {
  const session = sessionFromRequest(request);
  return session && UUID.test(session.id) ? { id: session.id, hash: sha256(session.token) } : null;
}
const NO_SESSION = { ok: false as const, status: 401, error: "Sign in to the Oasward support workspace." };

export async function staffOverview(request: Request): Promise<StaffResult<unknown>> {
  const who = actor(request);
  if (!who) return NO_SESSION;
  try {
    const result = await withSupportAuth((db) => db.query("select core.staff_overview($1::uuid,$2::bytea) as overview", [who.id, who.hash]));
    return { ok: true, value: result.rows[0]?.overview ?? null };
  } catch (error) { return refusal(error); }
}

export async function staffInvite(request: Request, input: { email: unknown; displayName: unknown; hours: unknown; sendEmail?: unknown }): Promise<StaffResult<{ token?: string; emailed: boolean; expiresInHours: number }>> {
  const who = actor(request);
  if (!who) return NO_SESSION;
  const email = typeof input.email === "string" ? input.email.trim() : "";
  const name = typeof input.displayName === "string" ? input.displayName.trim() : "";
  const hours = Number.isInteger(input.hours) ? Number(input.hours) : 24;
  if (!(await rateAllowed(request, "staff-invite", who.id))) return { ok: false, status: 429, error: "Too many invitations. Try again later." };
  // The token is made here and only its hash is kept. It is either emailed to the invited person or shown once to the administrator.
  const token = randomBytes(32).toString("base64url");
  try {
    await withSupportAuth((db) => db.query("select core.staff_invite($1::uuid,$2::bytea,$3::text,$4::text,$5::bytea,$6::integer)", [who.id, who.hash, email, name, sha256(token), hours]));
  } catch (error) { return refusal(error); }
  if (input.sendEmail === true) {
    const message = inviteEmail({ origin: process.env.MAVREN_ORIGIN || "https://oasward.com", token, name, hours });
    const sent = await mailTo(email.toLowerCase(), message.subject, message.text).catch(() => ({ error: "The mail was not sent." }));
    // Sent: the token stays out of the reply. Not sent: the invitation exists, so show the token once so it can be handed over another way.
    if ("ok" in sent) return { ok: true, value: { emailed: true, expiresInHours: hours } };
  }
  return { ok: true, value: { token, emailed: false, expiresInHours: hours } };
}

export async function staffCancelInvite(request: Request, id: unknown): Promise<StaffResult<boolean>> {
  const who = actor(request);
  if (!who) return NO_SESSION;
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, status: 400, error: "That invitation was not found." };
  try {
    const result = await withSupportAuth((db) => db.query("select core.staff_cancel_invite($1::uuid,$2::bytea,$3::uuid) as done", [who.id, who.hash, id]));
    return { ok: true, value: result.rows[0]?.done === true };
  } catch (error) { return refusal(error); }
}

export async function staffSetStatus(request: Request, id: unknown, status: unknown): Promise<StaffResult<boolean>> {
  const who = actor(request);
  if (!who) return NO_SESSION;
  if (typeof id !== "string" || !UUID.test(id) || (status !== "suspended" && status !== "revoked")) return { ok: false, status: 400, error: "That change is not allowed." };
  try {
    const result = await withSupportAuth((db) => db.query("select core.staff_set_status($1::uuid,$2::bytea,$3::uuid,$4::text) as done", [who.id, who.hash, id, status]));
    return { ok: true, value: result.rows[0]?.done === true };
  } catch (error) { return refusal(error); }
}

export async function staffRevokePasskey(request: Request, credentialId: unknown): Promise<StaffResult<boolean>> {
  const who = actor(request);
  if (!who) return NO_SESSION;
  if (typeof credentialId !== "string" || credentialId.length < 1 || credentialId.length > 1024) return { ok: false, status: 400, error: "That passkey was not found." };
  try {
    const result = await withSupportAuth((db) => db.query("select core.staff_revoke_credential($1::uuid,$2::bytea,$3::text) as done", [who.id, who.hash, credentialId]));
    return { ok: true, value: result.rows[0]?.done === true };
  } catch (error) { return refusal(error); }
}

export async function staffPasskeyOptions(request: Request): Promise<StaffResult<unknown>> {
  const who = actor(request);
  if (!who) return NO_SESSION;
  if (!(await rateAllowed(request, "staff-passkey", who.id))) return { ok: false, status: 429, error: "Too many attempts. Try again later." };
  try {
    const { rpID } = relyingParty();
    // The challenge bytes are made first so their hash can be stored with the begin call, as for sign-in and enrolment.
    const challengeBytes = randomBytes(32);
    const hash = sha256(challengeBytes);
    const began = await withSupportAuth((db) => db.query(
      "select challenge_id, operator_id, email, display_name, existing from core.staff_begin_credential($1::uuid,$2::bytea,$3::bytea)",
      [who.id, who.hash, hash],
    ));
    const row = began.rows[0];
    if (!row) return { ok: false, status: 503, error: "Could not start adding a passkey." };
    const options = await generateRegistrationOptions({
      rpName: "Oasward", rpID, challenge: new Uint8Array(challengeBytes),
      userName: String(row.email), userDisplayName: String(row.display_name),
      userID: Buffer.from(String(row.operator_id).replace(/-/g, ""), "hex"),
      attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      excludeCredentials: ((row.existing as string[]) ?? []).map((id) => ({ id })),
    });
    const cookie = setChallengeCookie(sealCeremony({
      kind: "credential", challengeId: String(row.challenge_id), challenge: options.challenge,
      challengeHash: hash.toString("base64url"), expiresAt: Date.now() + CHALLENGE_SECONDS * 1000,
    }));
    return { ok: true, value: options, cookie };
  } catch (error) { return refusal(error); }
}

export async function staffPasskeyVerify(request: Request, response: RegistrationResponseJSON): Promise<StaffResult<boolean>> {
  const who = actor(request);
  if (!who) return NO_SESSION;
  const ceremony = openCeremony(request, "credential");
  if (!ceremony) return { ok: false, status: 401, error: "Start adding the passkey again." };
  try {
    const { origin, rpID } = relyingParty();
    const verified = await verifyRegistrationResponse({
      response, expectedChallenge: ceremony.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    }).catch(() => null);
    if (!verified?.verified || !verified.registrationInfo) return { ok: false, status: 401, error: "The passkey could not be verified." };
    const credential = verified.registrationInfo.credential;
    await withSupportAuth((db) => db.query(
      "select core.staff_complete_credential($1::uuid,$2::bytea,$3::uuid,$4::bytea,$5::text,$6::bytea,$7::bigint,$8::text[])",
      [who.id, who.hash, ceremony.challengeId, Buffer.from(ceremony.challengeHash, "base64url"), credential.id, Buffer.from(credential.publicKey), credential.counter, credential.transports ?? []],
    ));
    return { ok: true, value: true, cookie: clearChallengeCookie() };
  } catch (error) { return refusal(error); }
}
