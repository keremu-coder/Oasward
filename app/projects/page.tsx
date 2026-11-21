import Panel from "./panel";

// Projects and budgets. A budget is approved by an owner or director who is neither the proposer nor the project manager. Costs come only from
// bank-confirmed payments and approved payroll runs, once each, and never beyond the budget. No money moves here.
export const dynamic = "force-dynamic";

export default function Projects() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Projects</h1>
      <p>
        Every project has a budget that someone independent approved. Money is charged to a project only from a payment the bank confirmed or a share of an approved payroll, and never beyond the budget.
      </p>
      <Panel />
    </main>
  );
}
