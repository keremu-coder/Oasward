import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { SITE_ORIGIN } from "@/lib/site";

const SHARE_IMAGE = `${SITE_ORIGIN}/og-oasward.png`;

type PublicPageMetadataInput = {
  title: string;
  description: string;
  path: string;
};

/** Build consistent, page-specific search and sharing metadata on the owned domain. */
export function publicPageMetadata({ title, description, path }: PublicPageMetadataInput): Metadata {
  const canonical = new URL(path, SITE_ORIGIN).toString();
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "website",
      url: canonical,
      siteName: BRAND,
      title,
      description,
      locale: "en_NG",
      images: [{ url: SHARE_IMAGE, width: 1200, height: 630, alt: "Oasward internal fraud and payment-control software" }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [SHARE_IMAGE],
    },
  };
}
