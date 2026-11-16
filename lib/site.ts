/** The bought domain. A vercel.app address is not used as the public origin. */
export const SITE_ORIGIN = "https://oasward.com";

export function siteOrigin(): string {
  const pinned = (process.env.MAVREN_ORIGIN || "").trim().replace(/\/$/, "");
  if (pinned && !pinned.includes(".vercel.app")) return pinned;
  return SITE_ORIGIN;
}
