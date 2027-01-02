import Link from "next/link";
import { publicPageMetadata } from "@/lib/seo";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";
import { LegalLinks } from "../legal";

export const metadata = publicPageMetadata({
  title: "Support | Oasward",
  description: "Get help with an Oasward company seat, payment-control record, account access or company book.",
  path: "/support",
});

export default function Support() {
  return (
    <main className="paper-page">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/" className="reg-back">Back</Link>
      </header>
      <h1>Support</h1>
      <p>Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. We reply within 2 working days.</p>
      <p><strong>Open the book.</strong> The owner needs the setup key from whoever installed it, then a code, six numbers from his phone, and the device that stays at the house.</p>
      <p><strong>A bill will not release.</strong> The person who asked cannot release it. A count has to come from the owner's list. A vendor tied to staff stays frozen. Red means do not pay.</p>
      <p><strong>No signal at the yard.</strong> Open it once while there is signal. After that the copy on the device works. Do not release a new bill until that copy has synced.</p>
      <p><strong>Delete a seat.</strong> <Link href="/delete-account">Delete this seat</Link>. Sign in first. The payment record stays.</p>
      <p><strong>This app does not pay anyone.</strong> It does not take a card. The company's bank still pays.</p>
      <LegalLinks />
    </main>
  );
}
