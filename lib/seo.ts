import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { SITE_ORIGIN } from "@/lib/site";

const SHARE_IMAGE = `${SITE_ORIGIN}/og-oasward.png`;

const INDEXABLE_PUBLIC_PATHS = new Set([
  "/",
  "/about",
  "/practice",
  "/privacy",
  "/terms",
  "/support",
  "/security",
]);

const NON_HTML_PATHS = new Set([
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/apple-touch-icon.png",
  "/og-oasward.png",
  "/favicon.ico",
  "/sw.js",
]);

/** Only deliberate public information pages may be indexed. */
export function shouldNoindexPath(pathname: string): boolean {
  if (INDEXABLE_PUBLIC_PATHS.has(pathname) || NON_HTML_PATHS.has(pathname)) return false;
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/") || pathname.startsWith("/icons/") || pathname.startsWith("/.well-known/")) return false;
  return true;
}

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
    twitter: { card: "summary_large_image", title, description, images: [SHARE_IMAGE] },
  };
}
