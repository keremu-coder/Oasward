import Tools from "./tools";

// Owner tool: compare the live book with the core mirror, copy decisions the mirror missed, and make a support report.
// The routes behind the buttons check that the person is the signed-in owner.
export const dynamic = "force-dynamic";

export default function CoreCheck() {
  return (
    <main style={{ maxWidth: 480, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Core mirror check</h1>
      <p>Sign in as the owner first. The answer appears under the buttons. Button 4 makes a report you can send to Oasward support: counts and yes/no answers only.</p>
      <Tools />
    </main>
  );
}
