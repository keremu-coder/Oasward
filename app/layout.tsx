import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import BackBar from "./back-bar";
import Boot from "./boot";
import ThemeToggle from "./theme-toggle";
import "./globals.css";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";
import { SITE_ORIGIN } from "@/lib/site";

const SITE_DESCRIPTION =
  "Oasward is business payment-control software that separates payment requests, delivery checks and approvals to help companies reduce internal fraud and financial loss.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: {
    default: "Oasward | Internal Fraud and Payment Control Software",
    template: "%s",
  },
  description: SITE_DESCRIPTION,
  applicationName: BRAND,
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: "black-translucent" },
  icons: { icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }, { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }], apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }] },
  formatDetection: { telephone: false, email: false, address: false },
  openGraph: {
    type: "website",
    url: SITE_ORIGIN,
    siteName: BRAND,
    title: "Oasward | Internal Fraud and Payment Control Software",
    description: SITE_DESCRIPTION,
    locale: "en_NG",
    images: [{ url: "/og-oasward.png", width: 1200, height: 630, alt: "Oasward, internal fraud and payment control software" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Oasward | Internal Fraud and Payment Control Software",
    description: SITE_DESCRIPTION,
    images: ["/og-oasward.png"],
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f1e9da" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0d14" },
  ],
};

const ORGANIZATION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${SITE_ORIGIN}/#organization`,
  name: BRAND,
  alternateName: "Oasward by JESUS KPEKPES LIMITED",
  legalName: "JESUS KPEKPES LIMITED",
  url: SITE_ORIGIN,
  email: SUPPORT_EMAIL,
  description: SITE_DESCRIPTION,
};

const THEME_SCRIPT = `try{var t=localStorage.getItem("oasward-theme");if(t==="dark"||t==="light"){document.documentElement.setAttribute("data-theme",t);var c=t==="dark"?"#0a0d14":"#f1e9da";document.querySelectorAll('meta[name=theme-color]').forEach(function(m){m.setAttribute("content",c)})}}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          type="application/ld+json"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_JSON_LD) }}
        />
        {/* Sets the remembered day or night before the first paint, so the page never flashes the wrong one. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Boot />
        <BackBar />
        {children}
        <ThemeToggle />
      </body>
    </html>
  );
}
