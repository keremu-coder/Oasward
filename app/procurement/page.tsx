// The way in to the buying screens, in the order a purchase moves. Each screen shows only what the signed-in seat may do.
import Go from "../go";

export const dynamic = "force-dynamic";

const steps = [
  ["/suppliers", "1. Suppliers", "Add a supplier, verify it, add and prove its bank account, declare any link."],
  ["/purchasing", "2. Buying", "Budgets, requests to buy, approvals, supplier quotations."],
  ["/orders", "3. Orders and delivery", "Make and approve the order, gate, count, receive the goods."],
  ["/payables", "4. Invoices and payments", "Invoice, match, payment, approval, bank reference, confirmation, reconcile."],
  ["/held-payments", "5. Held payments (owner)", "Payments the protection rules stopped. Only the owner decides."],
  ["/supplier-watch", "6. Supplier watch (owner and auditors)", "Suppliers that deserve a second look: new or shared bank accounts, links, patterns in invoices and orders."],
  ["/stock", "7. Stock", "Put received goods on the shelf record, request, approve and hand out stock, count with evidence, correct differences."],
  ["/assets", "8. Assets", "Register an asset, hand it over (the receiver must accept), check it in person, write it off."],
  ["/fuel", "9. Fuel", "The holder confirms fuel received with the meter reading; owners see fuel nobody confirmed and heavy use."],
  ["/trips", "10. Trips", "Plan, load and seal, accept the load by seal number, receive at the destination. Owners see overdue, short and broken-seal trips."],
  ["/payroll", "11. Workers and payroll", "Add workers, confirm them in person, change pay, prepare and approve the monthly payroll. No money moves."],
  ["/projects", "12. Projects", "Propose a project with a budget, get it approved independently, charge confirmed payments and payroll shares, never beyond the budget."],
  ["/investigations", "13. Investigations", "Findings that join records across screens (worker paid into a supplier account, pay after leaving, and more), and cases that someone other than the investigator closes."],
  ["/rates", "14. Exchange rates", "Record the day's dollar or other foreign rate and have a second person confirm it. Foreign orders and payments are judged against the company limits in naira using it."],
  ["/certificates", "15. Material certificates", "For steel and pipe: record the mill certificate and heat number against the delivery, attach it to the stock handed out, and see where every certificate went. One certificate can never cover more than it was issued for."],
  ["/phases", "16. Project phases", "Split a project into phases with their own budgets, approved by someone independent, and tag each charged cost to a phase. A project manager sees the projects he manages."],
  ["/crews", "17. Casual labour", "Daily-paid welders, riggers and labourers: confirm each in person, submit the day's crew sheet, and have someone else approve it before it is charged to the project."],
  ["/hires", "18. Hired equipment and subcontractors", "Hire a crane, truck or gang at an agreed rate and number of days, log the days worked, have someone else confirm them, and pay claims only for confirmed days at the agreed rate."],
  ["/morning", "19. Morning view", "One read-only screen for the owner: money out today, what waits for a decision and for how long, the findings, and the projects nearest their budget."],
  ["/detection-quality", "20. How the findings turned out (owner and auditors)", "For each kind of finding: cases opened, how they were closed, and which are being ignored."],
  ["/approval-limit", "21. Approval limit (owner)", "The amount at which an order or payment needs the owner or a director. A lower limit starts at once; a higher one after 24 hours. Every change is kept with its reason."],
  ["/tips", "22. Staff tips (owner and auditor)", "Give staff a private link to report theft or fraud without signing in or giving a name. The owner makes the link; the owner and the auditor read and close tips."],
  ["/spot-checks", "23. Surprise spot-checks (owner and auditor)", "Draw payments that have gone out, at random. Someone who took no part in a payment checks it against the invoice, delivery record and bank line."],
  ["/witnesses", "24. Outside witnesses (owner)", "Name an outside person who gets a private read-only list of every time the owner steps around a control. The owner sees when they last looked, and ending the link tells the witness."],
] as const;

export default function Procurement() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Buying and paying</h1>
      <p>A purchase moves through these screens in order. Every step is done by a different person. Oasward records and checks each step; the bank moves the money.</p>
      {steps.map(([href, title, about]) => (
        <Go key={href} href={href} style={{ display: "block", border: "1px solid currentColor", borderRadius: 8, padding: 14, margin: "12px 0", color: "inherit", textDecoration: "none" }}>
          <b>{title}</b>
          <div>{about}</div>
        </Go>
      ))}
    </main>
  );
}
