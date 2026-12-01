import Panel from "./panel";

// The owner-approval limit: who must approve large orders and payments.
export const dynamic = "force-dynamic";

export default function ApprovalLimit() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Approval limit</h1>
      <p>Orders and payments at or above this amount need the owner or a director to approve. A lower limit starts at once. A higher limit starts 24 hours after you ask, and the old limit applies until then. Every change is kept with your reason.</p>
      <Panel />
    </main>
  );
}
