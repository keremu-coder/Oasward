import Panel from "./panel";

// Surprise spot-checks: the database picks payments that have gone out, at random; someone who took no part compares each with the paperwork.
export const dynamic = "force-dynamic";

export default function SpotChecks() {
  return (
    <main style={{ maxWidth: 640, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Spot-checks</h1>
      <p>Draw a few payments that have gone out. The pick is random and nobody can steer it. Someone who took no part in a payment compares it with the invoice, the delivery record and the bank line. Studies of workplace fraud find that checks nobody can prepare for cut losses sharply.</p>
      <Panel />
    </main>
  );
}
