import Panel from "./panel";

// Flags about suppliers for the owner and auditors. A flag is a reason to look, not a finding.
export const dynamic = "force-dynamic";

export default function SupplierWatch() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Supplier watch</h1>
      <p>Things about suppliers that deserve a second look. A flag is a reason to check, not proof of anything wrong.</p>
      <Panel />
    </main>
  );
}
