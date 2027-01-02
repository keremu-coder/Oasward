import Link from "next/link";
import { publicPageMetadata } from "@/lib/seo";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";
import { LegalLinks } from "../legal";

export const metadata = publicPageMetadata({
  title: "Terms | Oasward",
  description: "Terms for using Oasward, the business payment-control software operated by JESUS KPEKPES LIMITED.",
  path: "/terms",
});

export default function Terms() {
  return (
    <main className="paper-page">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/" className="reg-back">Back</Link>
      </header>
      <h1>Terms</h1>
      <p className="muted">Last updated: 1 January 2027. Oasward is a software product operated by JESUS KPEKPES LIMITED, a company registered in Nigeria (the "Company").</p>
      <p><strong>1. Not a bank.</strong> {BRAND} holds a decision. It does not hold funds, move money, or connect to a bank. The company's bank still pays. Release in this book is not a transfer.</p>
      <p><strong>2. No promise that theft stops.</strong> One person cannot raise a vendor and pay that vendor inside this door. A false count, a payment sent outside this door, or an owner who presses Pay, can still lose money. {BRAND} does not claim fraud is gone.</p>
      <p><strong>3. The fee.</strong> A company is licensed by a contract. The price screen in the app is a guide. This app does not take a card and does not sell a subscription inside Apple or Samsung. Workers are not charged. The fee is not a cut of money stopped.</p>
      <p><strong>4. The record.</strong> Each line is tied to the line before it. Do not try to change the book outside the app. A count must be a person on the owner's list. Do not type a false count.</p>
      <p><strong>5. Seats.</strong> The owner gives a code. Deleting a seat removes that sign-in. It does not remove decisions already in the record. Officers cannot open the owner's seat.</p>
      <p><strong>6. Age.</strong> The person using a seat must be 18 or older. This app is not for children.</p>
      <p><strong>7. Contact.</strong> For questions about Oasward or these terms, contact the Company at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. We reply within 2 working days.</p>
      <LegalLinks />
    </main>
  );
}
