import Panel from "./panel";

// Budgets, requests to buy, and supplier quotations. The person who asks is never the person who approves.
export const dynamic = "force-dynamic";

export default function Purchasing() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Buying</h1>
      <p>
        Someone asks to buy something. A different person approves it against a budget. Then procurement collects supplier quotations, each with the supplier&apos;s document. Nobody approves their own request.
      </p>
      <Panel />
    </main>
  );
}
