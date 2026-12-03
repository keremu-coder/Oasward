import type { Metadata } from "next";
import SupportConsole from "./support-console";

export const metadata: Metadata = {
  title: "Oasward Platform Support",
  robots: { index: false, follow: false },
};

export default function PlatformSupportPage() {
  return <SupportConsole />;
}
