import Link from "next/link";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";
import { LegalLinks } from "../legal";
import { RegisterForm } from "./form";

export const metadata = {
  title: `Register your company | ${BRAND}`,
  description: "Use the invitation you were given to register your company.",
  robots: { index: false, follow: false },
  openGraph: { type: "website", url: "https://oasward.com/register", title: `Register your company | ${BRAND}`, description: "Use the invitation you were given to register your company.", },
};

const STEPS = [
  { title: "Register", text: "Use your invitation key and choose your own sign-in code." },
  { title: "We verify", text: "The owner checks your company and who you are." },
  { title: "You sign in", text: "Once approved, your company opens with your code." },
];

export default function Register() {
  return (
    <main className="reg">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/" className="reg-back">Back</Link>
      </header>
      <p className="reg-eyebrow">Company registration</p>
      <h1>Register your company</h1>
      <p className="reg-lede">
        Registration is by invitation only. Enter the key you were given. Nothing opens until the owner has approved your company.
      </p>
      <ol className="reg-steps">
        {STEPS.map((step, index) => (
          <li key={step.title}>
            <span className="reg-num">{index + 1}</span>
            <strong>{step.title}</strong>
            <small>{step.text}</small>
          </li>
        ))}
      </ol>
      <RegisterForm />
      <p className="reg-help">
        No invitation? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.<br />
        Want to see the book first? <Link href="/practice">Try the practice bills</Link>.
      </p>
      <LegalLinks />
    </main>
  );
}
