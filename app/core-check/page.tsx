// Owner tool: compare the live book with the core mirror, and copy decisions the mirror missed.
// Plain forms, no script. The routes behind them check that the person is the signed-in owner.
export const dynamic = "force-dynamic";

export default function CoreCheck() {
  const box = { maxWidth: 480, margin: "40px auto", padding: "0 16px", fontFamily: "system-ui, sans-serif", lineHeight: 1.5 } as const;
  const button = { display: "block", width: "100%", padding: "14px", margin: "12px 0", fontSize: 16, borderRadius: 8, border: "1px solid #888", background: "#fff" } as const;
  return (
    <main style={box}>
      <h1 style={{ fontSize: 22 }}>Core mirror check</h1>
      <p>Sign in as the owner first. Each button shows its answer on a plain page. Button 4 makes a report you can send to Oasward support: counts and yes/no answers only.</p>
      <form method="get" action="/api/core/health"><button style={button} type="submit">1. Test the database connection</button></form>
      <form method="get" action="/api/core/reconcile"><button style={button} type="submit">2. Compare the live book with the mirror</button></form>
      <form method="get" action="/api/support/report"><button style={button} type="submit">4. Make a support report (no customer content)</button></form>
      <form method="post" action="/api/core/reconcile"><button style={button} type="submit">3. Copy the decisions the mirror missed</button></form>
    </main>
  );
}
