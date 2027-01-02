import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Delete this seat | Oasward",
  robots: { index: false, follow: false },
  openGraph: { type: "website", url: "https://oasward.com/delete-account", title: "Delete this seat | Oasward", description: "Manage deletion of an Oasward company seat." },
};

export default function DeleteAccountLayout({ children }: { children: React.ReactNode }) {
  return children;
}
