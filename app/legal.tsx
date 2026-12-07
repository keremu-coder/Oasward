import Link from "next/link";

export function LegalLinks() {
  return (
    <nav className="legal" aria-label="Policies">
      <Link href="/about">About</Link>
      <Link href="/privacy">Privacy</Link>
      <Link href="/terms">Terms</Link>
      <Link href="/support">Support</Link>
      <Link href="/security">Security certificate</Link>
      <Link href="/delete-account">Delete this seat</Link>
    </nav>
  );
}
