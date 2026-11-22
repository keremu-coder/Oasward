import Panel from "./panel";

// Phases inside a project, for the project manager and the people who approve and charge.
export const dynamic = "force-dynamic";

export default function Phases() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Project phases</h1>
      <p>
        Split a project into phases such as engineering, procurement, fabrication and installation, each with its own budget. The phases together never exceed the project budget. An owner or director who is neither the proposer nor the project manager approves each phase. Then each cost charged to the project is tagged to a phase by someone other than the person who charged it, and never beyond the phase budget.
      </p>
      <Panel />
    </main>
  );
}
