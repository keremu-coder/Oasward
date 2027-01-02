import Link from "next/link";
import { publicPageMetadata } from "@/lib/seo";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";
import { LegalLinks } from "../legal";

export const metadata = publicPageMetadata({
  title: "Privacy | Oasward",
  description: "Privacy information for Oasward, operated by JESUS KPEKPES LIMITED, including data collection, use and deletion.",
  path: "/privacy",
});

export default function Privacy() {
  return (
    <main className="paper-page">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/" className="reg-back">Back</Link>
      </header>
      <h1>Privacy</h1>
      <p className="muted">Last updated: 1 January 2027. Oasward is operated by JESUS KPEKPES LIMITED (the "Company"). The Company is responsible for the operation of this service and the personal data described on this page.</p>
      <p><strong>What this is.</strong> {BRAND} is a payment-control book for a company. It does not hold money, it does not take a card, and it does not pay a vendor. The company's bank still pays.</p>
      <p><strong>What we collect.</strong> The name a company types for a chair. A sign-in code, stored only as a salted hash. The authenticator secret that makes the six numbers, and the spare codes, stored sealed. The public key of a device the owner registers. {BRAND} does not keep a face image and does not match a face to an identity card. Bills the company types: vendor, amount, purpose, who asked, site, invoice. When a company registers with an invitation: the chief executive's name, email or phone, and the company's registration number. A sign-in cookie. The host may keep a basic technical log, such as an IP address, to run the service.</p>
      <p><strong>What we do not collect.</strong> Card numbers, bank passwords, a precise location, contacts, photos, or a copy of an identity card. The app does not ask the phone for location, camera, microphone, or payment.</p>
      <p><strong>Why.</strong> To know which chair is signed in, to stop one person raising a bill and paying it, and to keep a record that cannot be quietly rewritten.</p>
      <p><strong>Who we share it with.</strong> We do not sell personal data. The sealed book is stored with our database provider (Supabase) and the app is hosted by Vercel. If the owner allows alerts, the phone's own notification service (Apple or Google) is told that a red bill needs the owner. The amount is not in that banner. An email or a text is sent only when the owner has connected that door, and only the words that a red bill needs them. People at the company see only the chair they hold. A witness note stores no name, and only the owner can read it. We share data if the law requires it.</p>
      <p><strong>How long.</strong> The code, the phone key, the device key and the name on that chair are deleted when that person deletes the seat. The payment decisions stay in the sealed record, because a decision cannot be wiped from this door. The owner can also erase the company names and bills they typed, but the payment, stock and audit records already in the sealed ledger are kept, because a recorded decision cannot be wiped. Closing a whole book is asked for through support.</p>
      <p><strong>Children.</strong> {BRAND} is a business tool. It is not for anyone under 18, and it is not designed for children.</p>
      <p><strong>Your rights.</strong> Under the Nigeria Data Protection Act you can ask to see, correct or delete your personal data. Delete the seat in the app, or email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. We reply within 2 working days. Some of the payment record may remain, as this page says.</p>
      <LegalLinks />
    </main>
  );
}
