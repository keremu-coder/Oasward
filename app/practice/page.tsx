import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { LegalLinks } from "../legal";
import { PracticeBook } from "./book";

export const metadata = {
  title: `Practice | ${BRAND}`,
  description: "Try the book on sample bills. Nothing here is saved and nothing here is a company.",
};

export default function Practice() {
  return (
    <main className="reg">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/register" className="reg-back">Back</Link>
      </header>
      <p className="reg-eyebrow">Practice</p>
      <h1>Try the book on sample bills</h1>
      <p className="reg-lede">
        These bills are made up. Open each one, see what the book checked, then decide. Nothing is saved, nothing is sent to anyone, and nothing here is your company.
      </p>
      <PracticeBook />
      <LegalLinks />
    </main>
  );
}
