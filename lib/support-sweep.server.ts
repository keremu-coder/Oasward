import { timingSafeEqual } from "node:crypto";
import { withSupportAuth } from "@/lib/core.server";

/** True only for `Authorization: Bearer <secret>` with the exact secret. A missing or short secret refuses everyone. */
export function cronAllowed(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32 || !header) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(header);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Records expired invitations once and removes used or old sign-in challenges and rate-limit rows. Counts only. */
export async function runSupportSweep(): Promise<{ challenges: number; rateLimits: number; invitesExpired: number }> {
  const result = await withSupportAuth((db) => db.query("select * from core.sweep_support_auth_scheduled()"));
  const row = result.rows[0] ?? {};
  return { challenges: Number(row.challenges_removed ?? 0), rateLimits: Number(row.rate_limits_removed ?? 0), invitesExpired: Number(row.invites_expired ?? 0) };
}
