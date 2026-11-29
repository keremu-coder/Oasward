"use client";

import { useState } from "react";

type Check = { ok: boolean; text: string };
type Bill = { id: string; vendor: string; what: string; amount: string; asked: string; checks: Check[]; answer: "pay" | "stop"; why: string };

/** Made-up bills. They are not stored, not sent, and not read from any company. */
const BILLS: Bill[] = [
  {
    id: "b1",
    vendor: "Eze Fuel Supply",
    what: "Diesel for the generators",
    amount: "₦4,200,000",
    asked: "Asked by Chinedu, procurement",
    checks: [
      { ok: true, text: "There is a purchase order for ₦4,200,000, the same amount." },
      { ok: true, text: "The gate counted 12,000 litres arriving." },
      { ok: true, text: "The vendor has papers and an account in its own name." },
      { ok: true, text: "The person who asked is not the person releasing." },
    ],
    answer: "pay",
    why: "Everything lines up. The book lets it go to the person who releases it.",
  },
  {
    id: "b2",
    vendor: "Delta Pipe & Fittings",
    what: "Pipe fittings",
    amount: "₦6,800,000",
    asked: "Asked by Chinedu, procurement",
    checks: [
      { ok: false, text: "The purchase order was for ₦5,200,000. This bill is ₦1,600,000 more." },
      { ok: true, text: "The gate counted the fittings arriving." },
      { ok: true, text: "The vendor has papers." },
    ],
    answer: "stop",
    why: "A bill above its purchase order is held until someone explains the extra.",
  },
  {
    id: "b3",
    vendor: "Marsh Site Services",
    what: "Site clearing, part 1 and part 2",
    amount: "₦1,950,000 + ₦1,950,000",
    asked: "Two bills, same morning, same vendor",
    checks: [
      { ok: false, text: "Two bills for the same vendor on the same day, each just under the ₦2,000,000 line." },
      { ok: false, text: "Together they are ₦3,900,000, which needs the owner." },
      { ok: true, text: "The vendor has papers." },
    ],
    answer: "stop",
    why: "Splitting a bill to stay under a limit is a common trick. The book adds them up and sends the total to the owner.",
  },
  {
    id: "b4",
    vendor: "Okoro Cement Trading",
    what: "Cement, 600 bags",
    amount: "₦3,100,000",
    asked: "Asked by Chinedu, procurement",
    checks: [
      { ok: false, text: "The vendor's bank account is the same as an account on the staff list." },
      { ok: true, text: "There is a purchase order for the same amount." },
      { ok: false, text: "No one counted the bags arriving." },
    ],
    answer: "stop",
    why: "A vendor tied to a staff member stays frozen. Red means do not pay.",
  },
];

export function PracticeBook() {
  const [open, setOpen] = useState<string | null>("b1");
  const [chosen, setChosen] = useState<Record<string, "pay" | "stop">>({});

  const done = Object.keys(chosen).length;
  const right = BILLS.filter((bill) => chosen[bill.id] === bill.answer).length;

  return (
    <section className="reg-card" aria-label="Sample bills">
      <p className="reg-hint">Practice only. {done} of {BILLS.length} decided.</p>
      {BILLS.map((bill) => {
        const pick = chosen[bill.id];
        const isOpen = open === bill.id;
        return (
          <div key={bill.id} className="prac-bill">
            <button type="button" className="prac-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : bill.id)}>
              <span>
                <strong>{bill.vendor}</strong>
                <small>{bill.what}</small>
              </span>
              <span className="prac-amount">{bill.amount}</span>
            </button>
            {isOpen ? (
              <div className="prac-body">
                <p className="reg-hint">{bill.asked}</p>
                <ul className="prac-checks">
                  {bill.checks.map((check) => (
                    <li key={check.text} className={check.ok ? "prac-ok" : "prac-bad"}>
                      <span aria-hidden="true">{check.ok ? "✓" : "✕"}</span>
                      <span>{check.text}</span>
                    </li>
                  ))}
                </ul>
                {pick ? (
                  <p className={pick === bill.answer ? "prac-result" : "reg-error"} role="status">
                    {pick === bill.answer ? "Good call. " : "The book would have said the other way. "}
                    {bill.why}
                  </p>
                ) : (
                  <div className="prac-actions">
                    <button type="button" className="primary" onClick={() => setChosen((now) => ({ ...now, [bill.id]: "pay" }))}>Let it go</button>
                    <button type="button" onClick={() => setChosen((now) => ({ ...now, [bill.id]: "stop" }))}>Hold it</button>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        );
      })}
      {done === BILLS.length ? (
        <p className="prac-result" role="status">You decided {right} of {BILLS.length} the way the book does. Your own company starts with no sample bills once the owner approves it.</p>
      ) : null}
    </section>
  );
}
