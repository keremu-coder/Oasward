import Panel from "./panel";

// Purchase orders and delivery. Each step is a different person: the one who orders, the one who approves, the one who authorizes delivery,
// the one at the gate, the one who counts, and the one who receives into the store.
export const dynamic = "force-dynamic";

export default function Orders() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Orders and delivery</h1>
      <p>
        An order is made from an approved request, approved by a different person, then delivered. The gate, the count and the store are each a different person, so goods cannot be received on one person&apos;s word.
      </p>
      <Panel />
    </main>
  );
}
