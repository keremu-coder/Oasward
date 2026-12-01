import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import BackBar from "./back-bar";
import DemoBanner from "./demo-banner";
import Boot from "./boot";
import ThemeToggle from "./theme-toggle";
import "./globals.css";
import { BRAND } from "@/lib/brand";
import { SITE_ORIGIN } from "@/lib/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: BRAND,
  description: "Payment control. One person cannot raise a vendor and pay that vendor.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: "black-translucent" },
  icons: { icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }, { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }], apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }] },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  minimumScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f1e9da" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0d14" },
  ],
};

const THEME_SCRIPT = `try{var t=localStorage.getItem("oasward-theme");if(t==="dark"||t==="light"){document.documentElement.setAttribute("data-theme",t);var c=t==="dark"?"#0a0d14":"#f1e9da";document.querySelectorAll('meta[name=theme-color]').forEach(function(m){m.setAttribute("content",c)})}}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Sets the remembered day or night before the first paint, so the page never flashes the wrong one. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Boot />
        <DemoBanner />
        <BackBar />
        {children}
        <ThemeToggle />
      </body>
    </html>
  );
}
