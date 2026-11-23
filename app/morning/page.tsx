import Panel from "./panel";

// The owner's morning view: one screen, read only.
export const dynamic = "force-dynamic";

export default function Morning() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Good morning</h1>
      <Panel />
    </main>
  );
}
