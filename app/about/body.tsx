import Link from "next/link";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";

/**
 * What the product is, in the words of the store listing (docs/store/listing.md).
 * Rendered on the server, so a visitor or a search engine can read it without signing in.
 * Keep to that listing's rules: no named sums, no promise that theft is gone, not a bank, no outside certificate.
 */
export function AboutBody() {
  return (
    <>
      <p>{BRAND} is a book a company uses before its bank pays.</p>
      <p><strong>One person cannot do both.</strong> One officer cannot raise a contractor and pay that contractor. Someone who did not ask for the payment has to see that the work arrived.</p>
      <p><strong>What stops a bill.</strong> A vendor tied to staff stays frozen. Bills split to slip under a limit are one bill. A price more than double the last price is shown in red. Red means do not pay.</p>
      <p><strong>The owner decides.</strong> The owner sees one list, in plain sentences, and presses Pay or No.</p>
      <p><strong>More than bills.</strong> The same book looks for trouble in stock, fuel, trips, payroll, projects, certificates, casual labour and hired equipment.</p>
      <p><strong>A record that is not quietly rewritten.</strong> Each line is tied to the line before it. The owner can issue a <Link href="/security">security certificate</Link> that says whether every line of the history matches the one before it. An outside auditor has not signed that key.</p>
      <p><strong>At the yard.</strong> It works at a yard after one open with signal.</p>
      <p><strong>What it is not.</strong> {BRAND} does not hold money, does not take a card, and does not connect to a bank. The company's bank still pays. It does not claim theft is gone.</p>
      <p><strong>Who it is for.</strong> Companies. A company is licensed by a contract. Workers are not charged. You must be 18 or older.</p>
      <p><strong>See it.</strong> <Link href="/practice">Open the practice book</Link>. It cannot move money.</p>
      <p><strong>Contact.</strong> <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. We reply within 2 working days.</p>
    </>
  );
}
