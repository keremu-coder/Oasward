import Link from "next/link";
import { publicPageMetadata } from "@/lib/seo";
import { BRAND } from "@/lib/brand";
import { LegalLinks } from "../legal";
import { PracticeBook } from "./book";
import { PracticeDemo } from "./demo";

export const metadata = publicPageMetadata({
  title: "Practice | Oasward",
  description: "Explore a sample Oasward payment workflow. The practice company and transactions are fictional and nothing is saved.",
  path: "/practice",
});

export default function Practice() {
  return (
    <main className="reg">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/register" className="reg-back">Back</Link>
      </header>
      <p className="reg-eyebrow">Practice</p>
      <h1>Watch Oasward protect a payment</h1>
      <p className="reg-lede">
        Follow one payment from the first request to the money. Everything here is made up: nothing is saved, nothing is sent to anyone, and nothing is your company.
      </p>
      <PracticeDemo />
      <h2 className="demo-next">Now sit in a seat and try it yourself</h2>
      <p className="reg-lede">Pick a seat, count, release or refuse. The desk answers the way the real one does.</p>
      <PracticeBook />
      <LegalLinks />
    </main>
  );
}
