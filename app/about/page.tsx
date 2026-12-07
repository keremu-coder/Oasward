import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { LegalLinks } from "../legal";
import { AboutBody } from "./body";

export const metadata = {
  title: `About | ${BRAND}`,
  description: "Oasward is a book a company uses before its bank pays. One officer cannot raise a contractor and pay that contractor.",
  alternates: { canonical: "/about" },
};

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
