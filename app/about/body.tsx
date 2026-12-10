import Link from "next/link";
import { BRAND, SUPPORT_EMAIL } from "@/lib/brand";

/**
 * What the product is, in the words of the store listing (docs/store/listing.md).
 * "What is not there yet" follows docs/OASWARD_KNOWN_LIMITATIONS.md and the capability matrix: change it when those change, and never state a date.
 * Rendered on the server, so a visitor or a search engine can read it without signing in.
 * Keep to that listing's rules: no named sums, no promise that theft is gone, not a bank, no outside certificate.
 * Company legal fields below are placeholders only. Fill them when the company is registered; do not invent them.
 */
export function AboutBody() {
  return (
    <>
      <p>{BRAND} is a book a company uses before its bank pays.</p>
      <p><strong>One person cannot do both.</strong> One officer cannot raise a contractor and pay that contractor. Someone who did not ask for the payment has to see that the work arrived.</p>

      <h2>The four leaks it closes</h2>
      <p><strong>Payments.</strong> A vendor tied to staff stays frozen. Bills split to slip under a limit are one bill. A price more than double the last price is shown in red. Red means do not pay. The person who asked cannot release.</p>
      <p><strong>Materials.</strong> Stock leaves the store only when one person asks, a second approves, and a third hands it out. A count needs evidence from someone other than the counter. A difference needs a different person to approve the adjustment.</p>
      <p><strong>Diesel.</strong> Fuel is issued through the same stock path. The person holding the machine confirms the litres and the meter. Use far above that machine's own earlier average is flagged. Unconfirmed fuel after a day is listed.</p>
      <p><strong>Payroll.</strong> Pay changes and payroll runs wait for a second seat. The book flags a worker paid into a supplier account, pay after a person has left, and a leaver's account reused.</p>

      <p><strong>The owner decides.</strong> The owner sees one list, in plain sentences, and presses Pay or No.</p>
      <p><strong>A record that is not quietly rewritten.</strong> Each line is tied to the line before it. The owner can issue a <Link href="/security">security certificate</Link> that says whether every line of the history matches the one before it. An outside auditor has not signed that key.</p>
      <p><strong>At the yard.</strong> It works at a yard after one open with signal.</p>
      <p><strong>What it is not.</strong> {BRAND} does not hold money, does not take a card, and does not connect to a bank as the payer. The company's bank still pays. It does not claim theft is gone.</p>
      <p><strong>Who it is for.</strong> Companies. A company is licensed by a contract. Workers are not charged. You must be 18 or older.</p>
      <p><strong>See it.</strong> <Link href="/practice">Open the practice book</Link>. It cannot move money.</p>
      <p><strong>Contact.</strong> <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. We reply within 2 working days.</p>

      <h2>What is not there yet</h2>
      <p><strong>No bank is connected.</strong> Today a person types the bank's confirmation from the statement, and the book marks it as not verified by a bank. Reading the confirmation from the bank itself is planned. It is not built.</p>
      <p><strong>The checks are rules.</strong> The book flags what its rules describe. It does not use AI to judge people. How often a flag is right is not known until real cases are closed.</p>
      <p><strong>People who plan together.</strong> Shared accounts, split bills and repeated amounts are seen. A map of who is tied to whom across staff, suppliers and approvals does not exist yet.</p>
      <p><strong>Groups of companies.</strong> One book serves one company. Subsidiaries under one group are planned. They are not built.</p>
      <p><strong>Other software.</strong> The book does not import from accounting, payroll or ERP software.</p>
      <p><strong>Outside testing.</strong> An independent security test has not been done.</p>

      <h2>Who runs it</h2>
      <p>The current name is {BRAND}. The registered company name has not yet been decided; registration details will be added when confirmed.</p>
      <dl className="about-company">
        <dt>Current name</dt>
        <dd>{BRAND}</dd>
        <dt>Legal company name</dt>
        <dd>Not yet decided</dd>
        <dt>CAC number</dt>
        <dd>—</dd>
        <dt>Registered address</dt>
        <dd>—</dd>
        <dt>Named people</dt>
        <dd>—</dd>
      </dl>
    </>
  );
}
