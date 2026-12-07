import Panel from "./panel";

// The owner makes the private tip link; the owner and the auditor read and handle what comes in.
export const dynamic = "force-dynamic";

export default function Tips() {
  return (
    <main style={{ maxWidth: 600, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Staff tips</h1>
      <p>Give staff a private link. They can tell you about theft or fraud without signing in and without giving a name. Studies of workplace fraud find that most cases are first caught by a tip, and many small firms have no way to receive one.</p>
      <Panel />
    </main>
  );
}
