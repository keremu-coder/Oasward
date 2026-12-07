import type { MetadataRoute } from "next";
import { SITE_ORIGIN } from "@/lib/site";

/** The pages a stranger may read. Nothing behind sign-in is listed. */
export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/about", "/practice", "/privacy", "/terms", "/support", "/security"].map((path) => ({ url: `${SITE_ORIGIN}${path}` }));
}
