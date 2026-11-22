import Panel from "./panel";

// Hired equipment and subcontractors against a project.
export const dynamic = "force-dynamic";

export default function Hires() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Hired equipment and subcontractors</h1>
      <p>
        Cranes, trucks, welding sets and gangs hired by the day. One person proposes the hire with its rate and number of days, and an owner or director who did not propose it approves it, inside the project budget. The site logs each day worked, and a different person confirms it. The supplier is claimed only for confirmed days, at the agreed rate. A third person certifies the claim, and only then is it charged to the project. No money moves here.
      </p>
      <Panel />
    </main>
  );
}
