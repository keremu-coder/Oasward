import Panel from "./panel";

// Stock control. Goods come in from received deliveries, go out only on a request that three different people handle,
// and any difference found by a physical count is corrected only with evidence and a fourth, independent decision.
export const dynamic = "force-dynamic";

export default function Stock() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Stock</h1>
      <p>
        What is on the shelf, and why it changed. Stock goes out only when one person asks, a second approves and a third hands it over. A count that differs from the record is corrected only with evidence and a decision by someone who did not count it.
      </p>
      <Panel />
    </main>
  );
}
