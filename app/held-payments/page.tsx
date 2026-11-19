import Panel from "./panel";

// Owner page: payments that Oasward's protection held for the owner. Release or reject each one with fresh six numbers.
export const dynamic = "force-dynamic";

export default function HeldPayments() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Payments held for you</h1>
      <p>
        When a payment looks risky (a new supplier account, an invoice that does not match what arrived, or a large amount), it waits here. Only you can release or reject it, and each decision needs your six numbers typed now.
      </p>
      <Panel />
    </main>
  );
}
