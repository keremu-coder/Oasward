import Panel from "./panel";

// Invoices and payments. The invoice is matched against the order and the goods received; a risky payment waits for the owner on the Held payments screen.
export const dynamic = "force-dynamic";

export default function Payables() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Invoices and payments</h1>
      <p>
        An invoice is paid only if it matches the order and the goods that really arrived. Every step after that is a different person, and nothing here moves money: the bank reference and the bank confirmation are typed from the bank.
      </p>
      <Panel />
    </main>
  );
}
