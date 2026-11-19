import Panel from "./panel";

// Suppliers: propose one, verify one (a different person), add its bank account, and declare any link you have to it.
export const dynamic = "force-dynamic";

export default function Suppliers() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Suppliers</h1>
      <p>
        A supplier is used only after a different person verifies it. Before you quote, order or approve for a supplier, say whether you have any link to it. A declared link means someone else must act.
      </p>
      <Panel />
    </main>
  );
}
