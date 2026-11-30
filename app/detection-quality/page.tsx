import Panel from "./panel";

// How each rule's cases ended, for the owner and auditors.
export const dynamic = "force-dynamic";

export default function DetectionQuality() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>How the findings turned out</h1>
      <p>For each kind of finding: how many cases were opened and how they were closed. A rule that is mostly explained may be too noisy. A rule with cases left open for weeks is being ignored.</p>
      <Panel />
    </main>
  );
}
