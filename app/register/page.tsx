import Link from "next/link";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";
import { LegalLinks } from "../legal";
import { RegisterForm } from "./form";

export const metadata = {
  title: `Register your company | ${BRAND}`,
  description: "Use the invitation you were given to register your company.",
};

export default function Register() {
  return (
    <main className="paper-page">
      <p className="mark">{BRAND}</p>
      <Link href="/" className="back">Back to the book</Link>
      <h1>Register your company</h1>
      <p>
        {BRAND} does not take a company without an invitation. If you are the chief executive and were given an invitation key, write it here with the same email or phone it was made for. Your registration then waits for the owner to check who you are. Nothing opens until it is approved, and you will be told how to sign in after that.
      </p>
      <p className="muted">No invitation? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      <RegisterForm />
      <LegalLinks />
    </main>
  );
}
