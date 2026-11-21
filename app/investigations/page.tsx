import Panel from "./panel";

// Findings that cross modules, and the cases that follow them. A finding is a question, not a verdict. The person who opens a case cannot close it.
export const dynamic = "force-dynamic";

export default function Investigations() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Investigations</h1>
      <p>
        These findings join records that no single screen shows together. A finding is a question to check, not proof of wrongdoing. Open a case, write down what you check, and an owner or director who did not open it decides the outcome.
      </p>
      <Panel />
    </main>
  );
}
