import Link from "next/link";
import { publicPageMetadata } from "@/lib/seo";
import { BRAND } from "@/lib/brand";
import { LegalLinks } from "../legal";
import { AboutBody } from "./body";

export const metadata = publicPageMetadata({
  title: "About | Oasward",
  description: "Oasward is business payment-control software that separates payment requests, independent delivery checks and owner approvals to help companies reduce internal fraud and financial loss.",
  path: "/about",
});

export default function About() {
  return (
    <main className="paper-page">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/" className="reg-back">Sign in</Link>
      </header>
      <h1>What {BRAND} is</h1>
      <AboutBody />
      <LegalLinks />
    </main>
  );
}
