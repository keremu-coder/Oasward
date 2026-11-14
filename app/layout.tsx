import type { Metadata, Viewport } from "next";
import Boot from "./boot";
import "./globals.css";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: BRAND,
  description: "Payment control. One person cannot raise a vendor and pay that vendor.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: BRAND },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f1ea",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Boot />
        {children}
      </body>
    </html>
  );
}
